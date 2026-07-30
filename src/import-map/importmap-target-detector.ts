import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";

export type ImportMapTarget = "browser" | "nodejs";

/**
 * Detection order, from most to least reliable:
 *   1. Any .html file exists under watchFolders -> browser, full stop.
 *      package.json presence does NOT compete with this: almost every
 *      real frontend project also has a package.json (bundler, linter,
 *      etc.), so treating the two as co-equal signals made the common
 *      case (both present) register as "ambiguous" -- that was a bug, not
 *      a deliberate tie. .html existing is decisive on its own.
 *   2. No .html, package.json exists -> Node.js.
 *   3. Neither exists -> null, caller should ask the user.
 */
export async function detectImportMapTarget(
	host: IHost,
	workspaceRootPath: string,
	watchFolders: string[],
): Promise<ImportMapTarget | null> {
	const hasHtmlFile = await workspaceContainsHtmlFile(workspaceRootPath, watchFolders);
	if (hasHtmlFile) return "browser";

	const packageJsonPath = host.join(workspaceRootPath, FILENAMES.PACKAGE_JSON);
	const hasPackageJson = await host.fileExists(packageJsonPath);
	if (hasPackageJson) return "nodejs";

	return null;
}

/** Presents a quick-pick when detection couldn't decide. Returns null if the user cancels. */
export async function pickImportMapTargetManually(): Promise<ImportMapTarget | null> {
	const pickedLabel = await vscode.window.showQuickPick(
		["Browser (writes an HTML import map)", "Node.js (writes package.json #imports)"],
		{ placeHolder: "Couldn't auto-detect the project type -- which is this?" },
	);
	if (!pickedLabel) return null;
	return pickedLabel.startsWith("Browser") ? "browser" : "nodejs";
}

async function workspaceContainsHtmlFile(workspaceRootPath: string, watchFolders: string[]): Promise<boolean> {
	if (watchFolders.length === 0) return false;
	const folderGlob = watchFolders.length > 1 ? `{${watchFolders.join(",")}}` : watchFolders[0];
	const pattern = new vscode.RelativePattern(workspaceRootPath, `${folderGlob}/**/*.html`);
	const matches = await vscode.workspace.findFiles(pattern, "**/node_modules/**", 1);
	return matches.length > 0;
}
