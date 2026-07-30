/**
 * node:path's relative() returns e.g. "time.js" for a same-directory
 * sibling or "..\\utils\\time.js" on Windows — neither is a valid ESM
 * import specifier. Forces forward slashes and a leading "./"/"../".
 */
export function toImportSpecifier(relativePathText: string): string {
	const posixPath = relativePathText.replace(/\\/g, "/");
	return posixPath.startsWith(".") ? posixPath : `./${posixPath}`;
}

/**
 * Builds a display path for log messages: "<workspaceFolderName>/<relative path>",
 * e.g. "/home/user/Projects/scripting/src/background/background.ts" with
 * workspaceRootPath ".../scripting" -> "scripting/src/background/background.ts".
 * Includes the workspace folder's own name (not just the bare relative
 * path) so multi-root workspaces with same-named subfolders stay
 * unambiguous in the output panel. Takes anything shaped like IHost's
 * getRelativePath/getBaseName rather than importing IHost directly, to
 * avoid a circular import between host/ and shared/.
 */
export function toWorkspaceDisplayPath(
	host: {
		getRelativePath(fromDirectoryPath: string, toFilePath: string): string;
		getBaseName(filePath: string): string;
	},
	workspaceRootPath: string,
	absolutePath: string,
): string {
	const relativeSpecifier = host.getRelativePath(workspaceRootPath, absolutePath); // already "./foo/bar" style
	const withoutLeadingDotSlash = relativeSpecifier.replace(/^\.\//, "");
	return withoutLeadingDotSlash;
}
