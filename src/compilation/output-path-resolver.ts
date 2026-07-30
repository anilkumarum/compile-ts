import type { IHost } from "../host/ihost.ts";
import type { ResolvedTsconfig } from "./tsconfig-resolver.ts";
import { OUTPUT_LOCATION, FILE_EXTENSIONS } from "../shared/constants.ts";

export type OutputLocationSettings = {
	outputLocation: string;
	dedicatedOutputFolder: string | undefined;
};

/**
 * Resolves where a compiled .js file should be written. The VS Code
 * setting compilets.compiler.outputLocation is authoritative over
 * tsconfig.json's outDir — "sameFolderAsSource" is a placement mode
 * tsconfig cannot express at all, so the extension setting decides output
 * *placement*, while tsconfig remains the source of truth for compile
 * *behavior* (module kind, erasableSyntaxOnly, sourceMap, etc.).
 *
 * When in "separateFolder" mode: an explicit dedicatedOutputFolder setting
 * is always resolved relative to the workspace root (a single VS Code
 * setting can't reasonably be nested-tsconfig-aware). If that setting is
 * unset, the fallback is the owning tsconfig's own outDir — resolved
 * relative to *that tsconfig's directory*, matching tsc's own behavior for
 * project-references-style nested tsconfig.json files — then "out".
 */
export function resolveOutputFilePath(
	host: IHost,
	workspaceRootPath: string,
	sourceFilePath: string,
	resolvedTsconfig: ResolvedTsconfig,
	outputLocationSettings: OutputLocationSettings,
): string {
	const jsFilePath = sourceFilePath.replace(
		new RegExp(`${escapeRegExp(FILE_EXTENSIONS.TYPESCRIPT)}$`),
		FILE_EXTENSIONS.JAVASCRIPT,
	);

	if (outputLocationSettings.outputLocation === OUTPUT_LOCATION.SAME_FOLDER_AS_SOURCE) return jsFilePath;

	if (outputLocationSettings.dedicatedOutputFolder) {
		const pathRelativeToRoot = stripLeadingSeparator(jsFilePath.slice(workspaceRootPath.length));
		return host.join(workspaceRootPath, outputLocationSettings.dedicatedOutputFolder, pathRelativeToRoot);
	}

	const outDirName = resolvedTsconfig.outDir ?? "out";
	const pathRelativeToTsconfigDir = stripLeadingSeparator(
		jsFilePath.slice(resolvedTsconfig.tsconfigDirectoryPath.length),
	);
	return host.join(resolvedTsconfig.tsconfigDirectoryPath, outDirName, pathRelativeToTsconfigDir);
}

function stripLeadingSeparator(pathText: string): string {
	return pathText.replace(/^[/\\]/, "");
}

function escapeRegExp(literalText: string): string {
	return literalText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
