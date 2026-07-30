import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";
import { resolveOutputFilePath, type OutputLocationSettings } from "../compilation/output-path-resolver.ts";
import { toSourceExtension } from "../compilation/path-alias-resolver.ts";
import type { ResolvedTsconfig } from "../compilation/tsconfig-resolver.ts";

/**
 * Writes tsconfig `paths` aliases into package.json's "imports" field,
 * rewriting each alias key to Node's required "#"-prefixed form (e.g.
 * "@utils/*" -> "#utils/*") and pointing the target at the alias's
 * *compiled output* location, not its source location -- so
 * `node ./out/index.js` (or wherever compiled output lands) resolves
 * "#utils/time.js" correctly on its own, without this extension involved
 * at runtime.
 *
 * This only ever touches internal aliases declared in tsconfig.json.
 * External npm packages are never written here -- Node already resolves
 * those natively via node_modules, unlike a browser, which is the whole
 * reason import maps exist for the browser case but not this one.
 */
export async function writeNodeImports(
	host: IHost,
	workspaceRootPath: string,
	resolvedTsconfig: ResolvedTsconfig,
	outputLocationSettings: OutputLocationSettings,
): Promise<string | null> {
	if (!resolvedTsconfig.paths || Object.keys(resolvedTsconfig.paths).length === 0) return null;

	const packageJsonPath = host.join(resolvedTsconfig.tsconfigDirectoryPath, FILENAMES.PACKAGE_JSON);
	if (!(await host.fileExists(packageJsonPath))) {
		host.logLine(
			`No package.json found next to ${resolvedTsconfig.tsconfigDirectoryPath} -- skipping Node imports for its paths aliases.`,
			"warning",
		);
		return null;
	}

	const packageJsonDirectoryPath = host.getParentDirectory(packageJsonPath);
	const nodeImports: Record<string, string> = {};

	for (const [aliasKey, targetPatterns] of Object.entries(resolvedTsconfig.paths)) {
		const targetPattern = targetPatterns[0];
		if (!targetPattern) continue;

		nodeImports[toNodeImportKey(aliasKey)] = await resolveNodeImportTarget(
			host,
			workspaceRootPath,
			resolvedTsconfig,
			outputLocationSettings,
			targetPattern,
			packageJsonDirectoryPath,
		);
	}

	const existingPackageJson = await readPackageJson(host, packageJsonPath);
	if (existingPackageJson === null) return null;

	const existingImports = (existingPackageJson.imports as Record<string, string> | undefined) ?? {};
	existingPackageJson.imports = { ...existingImports, ...nodeImports };

	await host.writeTextFile(packageJsonPath, `${JSON.stringify(existingPackageJson, null, 2)}\n`);
	return packageJsonPath;
}

/** "@utils/*" -> "#utils/*"; anything not already "@"- or "#"-prefixed gets "#" prepended (Node requires it). */
function toNodeImportKey(aliasKey: string): string {
	if (aliasKey.startsWith("@")) return `#${aliasKey.slice(1)}`;
	if (aliasKey.startsWith("#")) return aliasKey;
	return `#${aliasKey}`;
}

/**
 * Computes the package.json#imports target for one alias's target
 * pattern, reusing resolveOutputFilePath itself (via a sentinel filename
 * for wildcard directory patterns) rather than re-deriving the
 * sameFolderAsSource-vs-separateFolder placement rules a second time.
 */
async function resolveNodeImportTarget(
	host: IHost,
	workspaceRootPath: string,
	resolvedTsconfig: ResolvedTsconfig,
	outputLocationSettings: OutputLocationSettings,
	targetPattern: string,
	packageJsonDirectoryPath: string,
): Promise<string> {
	const wildcardIndex = targetPattern.indexOf("*");

	if (wildcardIndex === -1) {
		const targetSourcePath = host.join(resolvedTsconfig.tsconfigDirectoryPath, toSourceExtension(targetPattern));
		const targetOutputPath = resolveOutputFilePath(
			host,
			workspaceRootPath,
			targetSourcePath,
			resolvedTsconfig,
			outputLocationSettings,
		);
		return host.getRelativePath(packageJsonDirectoryPath, targetOutputPath);
	}

	const targetPrefix = targetPattern.slice(0, wildcardIndex);
	const targetPrefixDirectory = host.join(resolvedTsconfig.tsconfigDirectoryPath, targetPrefix);
	const sentinelSourcePath = host.join(targetPrefixDirectory, "__compilets_sentinel__.ts");
	const sentinelOutputPath = resolveOutputFilePath(
		host,
		workspaceRootPath,
		sentinelSourcePath,
		resolvedTsconfig,
		outputLocationSettings,
	);
	const outputDirectory = host.getParentDirectory(sentinelOutputPath);

	const markerPath = host.join(outputDirectory, "__marker__");
	const relativeToMarker = host.getRelativePath(packageJsonDirectoryPath, markerPath);
	return relativeToMarker.replace(/\/__marker__$/, "/*");
}

async function readPackageJson(host: IHost, packageJsonPath: string): Promise<Record<string, unknown> | null> {
	try {
		const rawContent = await host.readTextFile(packageJsonPath);
		return JSON.parse(rawContent);
	} catch (parseError) {
		host.logLine(
			`Could not parse ${packageJsonPath} -- leaving it untouched: ${(parseError as Error).message}`,
			"warning",
		);
		return null;
	}
}
