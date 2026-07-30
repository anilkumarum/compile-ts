import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { LexerService } from "../import-map/lexer-service.ts";
import { DependencyRegistry } from "../import-map/registry.ts";
import { EntryResolver } from "../import-map/entry-resolver.ts";
import { writeImportMapToHtml } from "../import-map/html-importmap-writer.ts";
import { writeNodeImports } from "../import-map/node-imports-writer.ts";
import { isChromeExtensionProject } from "../import-map/chrome-extension-detector.ts";
import {
	detectImportMapTarget,
	pickImportMapTargetManually,
	type ImportMapTarget,
} from "../import-map/importmap-target-detector.ts";
import { findAliasMatch } from "../compilation/path-alias-resolver.ts";
import { FILE_EXTENSIONS, IMPORTMAP_TARGET } from "../shared/constants.ts";
import type { WorkspaceConfig } from "../config/workspace-config.ts";
import type { TsconfigResolver } from "../compilation/tsconfig-resolver.ts";

/**
 * Registered as compilets.generateImportMap. Routes to one of two
 * completely different writers depending on project type:
 *   - browser: scans watched .ts files for bare (external) ESM imports,
 *     writes importmap.json, and inserts/updates a
 *     <script type="importmap"> block in an HTML file.
 *   - nodejs: writes tsconfig `paths` aliases into package.json's
 *     "#"-prefixed "imports" field. Never touches external npm packages —
 *     Node resolves those on its own.
 * Chrome extensions are detected first and refused outright: Manifest V3's
 * CSP blocks inline import maps in extension pages, so writing one would
 * silently fail at runtime.
 */
export async function runGenerateImportMapCommand(
	host: IHost,
	workspaceConfigsByRoot: WorkspaceConfig[],
): Promise<void> {
	const lexerService = new LexerService();

	for (const workspaceConfig of workspaceConfigsByRoot) {
		await generateForRoot(host, workspaceConfig, lexerService);
	}
}

async function generateForRoot(
	host: IHost,
	workspaceConfig: WorkspaceConfig,
	lexerService: LexerService,
): Promise<void> {
	const workspaceRootPath = workspaceConfig.getWorkspaceRootPath();

	if (await isChromeExtensionProject(host, workspaceRootPath)) {
		vscode.window.showWarningMessage(
			"This looks like a Chrome/WebExtension project (manifest.json found). Manifest V3's content-security-policy " +
				"blocks inline import maps in extension pages, so one wasn't generated. Internal @alias imports are still " +
				"rewritten to relative paths automatically at compile time — vendor any external npm packages as local " +
				"files with relative imports instead.",
		);
		return;
	}

	const watchFolders = await workspaceConfig.getWatchFolders();
	if (watchFolders.length === 0) return;

	const tsconfigResolver = workspaceConfig.getTsconfigResolver();
	const resolvedTsconfig = await tsconfigResolver.resolveForWorkspaceRoot();

	const target = await resolveTarget(host, workspaceConfig, watchFolders);
	if (!target) return; // ambiguous and the user cancelled the picker

	if (target === "nodejs") {
		await runNodejsTarget(host, workspaceConfig, resolvedTsconfig);
		return;
	}

	await runBrowserTarget(host, workspaceConfig, tsconfigResolver, watchFolders, lexerService);
}

async function resolveTarget(
	host: IHost,
	workspaceConfig: WorkspaceConfig,
	watchFolders: string[],
): Promise<ImportMapTarget | null> {
	const configuredTarget = workspaceConfig.getImportMapTarget();
	if (configuredTarget === IMPORTMAP_TARGET.BROWSER) return "browser";
	if (configuredTarget === IMPORTMAP_TARGET.NODEJS) return "nodejs";

	const detectedTarget = await detectImportMapTarget(host, workspaceConfig.getWorkspaceRootPath(), watchFolders);
	if (detectedTarget) return detectedTarget;

	return pickImportMapTargetManually();
}

async function runNodejsTarget(
	host: IHost,
	workspaceConfig: WorkspaceConfig,
	resolvedTsconfig: Awaited<ReturnType<TsconfigResolver["resolveForWorkspaceRoot"]>>,
): Promise<void> {
	const writtenPath = await writeNodeImports(
		host,
		workspaceConfig.getWorkspaceRootPath(),
		resolvedTsconfig,
		workspaceConfig.getOutputLocationSettings(),
	);

	writtenPath
		? host.logLine(`Wrote package.json #imports to ${writtenPath}`, "info")
		: host.logLine("No paths aliases (or no package.json) found -- nothing written for the Node.js target.", "info");
}

async function runBrowserTarget(
	host: IHost,
	workspaceConfig: WorkspaceConfig,
	tsconfigResolver: TsconfigResolver,
	watchFolders: string[],
	lexerService: LexerService,
): Promise<void> {
	const workspaceRootPath = workspaceConfig.getWorkspaceRootPath();
	const tsFiles = await findWatchedTsFiles(workspaceRootPath, watchFolders);
	if (tsFiles.length === 0) {
		host.logLine("No .ts files found under watchFolders -- nothing to scan for the import map.", "info");
		return;
	}

	const bareSpecifiers = await collectBareExternalSpecifiers(host, tsFiles, lexerService, tsconfigResolver);

	const registry = await DependencyRegistry.create(host, workspaceRootPath);
	const hasChanges = bareSpecifiers.size > 0 && registry.register([...bareSpecifiers]);
	if (hasChanges) await registry.save();

	bareSpecifiers.size === 0
		? host.logLine("No external (npm) imports found -- writing an empty import map.", "info")
		: await warnAboutUnresolvedSpecifiers(host, workspaceRootPath, bareSpecifiers);

	// Always writes, even with zero entries -- a silent no-op here previously left users with no
	// feedback at all about whether the command did anything.
	const updatedHtmlPath = await writeImportMapToHtml(host, workspaceRootPath, registry.getImportMap());
	updatedHtmlPath
		? host.logLine(`Updated import map in ${updatedHtmlPath}`, "info")
		: host.logLine("No .html file found (active editor or index.html) -- importmap.json was still written.", "info");
}

async function findWatchedTsFiles(workspaceRootPath: string, watchFolders: string[]): Promise<vscode.Uri[]> {
	const folderGlob = watchFolders.length > 1 ? `{${watchFolders.join(",")}}` : watchFolders[0];
	const pattern = new vscode.RelativePattern(workspaceRootPath, `${folderGlob}/**/*${FILE_EXTENSIONS.TYPESCRIPT}`);
	const matchedFiles = await vscode.workspace.findFiles(pattern, "**/node_modules/**");
	return matchedFiles.filter((uri) => !uri.fsPath.endsWith(FILE_EXTENSIONS.DECLARATION));
}

/**
 * Bare specifiers that also match a tsconfig `paths` alias are excluded —
 * those are rewritten to relative imports at compile time (see
 * path-alias-resolver.ts) and must never be treated as external vendor
 * dependencies, which was a real bug in an earlier version of this
 * command: "@utils/time.js" was being registered as if it were an npm
 * package. Each file's *own* nearest tsconfig.json is checked, not just
 * the workspace root's, since nested tsconfigs can declare different paths.
 */
async function collectBareExternalSpecifiers(
	host: IHost,
	tsFiles: vscode.Uri[],
	lexerService: LexerService,
	tsconfigResolver: TsconfigResolver,
): Promise<Set<string>> {
	const bareSpecifiers = new Set<string>();

	for (const tsFileUri of tsFiles) {
		const sourceText = await host.readTextFile(tsFileUri.fsPath);
		const specifierRanges = await lexerService.getEsmImportSpecifierRanges(sourceText);
		if (specifierRanges.length === 0) continue;

		const fileTsconfig = await tsconfigResolver.resolveForFile(tsFileUri.fsPath);
		for (const range of specifierRanges) {
			if (!isBareSpecifier(range.specifierText)) continue;
			if (fileTsconfig.paths && findAliasMatch(range.specifierText, fileTsconfig.paths)) continue;
			bareSpecifiers.add(range.specifierText);
		}
	}

	return bareSpecifiers;
}

async function warnAboutUnresolvedSpecifiers(
	host: IHost,
	workspaceRootPath: string,
	bareSpecifiers: Set<string>,
): Promise<void> {
	const entryResolver = new EntryResolver(host, workspaceRootPath);
	const unresolvedSpecifiers: string[] = [];

	for (const specifier of bareSpecifiers) {
		const entryPath = await entryResolver.resolveEntryPath(specifier);
		entryPath === null && unresolvedSpecifiers.push(specifier);
	}

	if (unresolvedSpecifiers.length === 0) return;
	host.logLine(
		`Could not resolve on disk: ${unresolvedSpecifiers.join(", ")}. They're still in importmap.json, but you'll need to vendor them manually.`,
		"warning",
	);
}

function isBareSpecifier(specifierText: string): boolean {
	return !specifierText.startsWith(".") && !specifierText.startsWith("/");
}
