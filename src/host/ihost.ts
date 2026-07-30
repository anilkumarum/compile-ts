/** Log severities accepted by IHost.logLine. */
export type LogLevel = "trace" | "debug" | "info" | "warning" | "error";

/**
 * Everything compilation, config-resolution, and the import-map feature
 * need from the outside world. No file under compilation/ or import-map/
 * imports "vscode" directly — they only depend on this interface, which
 * keeps that logic runnable and testable outside the extension host.
 */
export interface IHost {
	fileExists(filePath: string): Promise<boolean>;
	readTextFile(filePath: string): Promise<string>;
	writeTextFile(filePath: string, contents: string): Promise<void>;
	deleteFile(filePath: string): Promise<void>;
	join(...pathSegments: string[]): string;
	/** Returns the parent directory of a path. Returns the same path if already at a filesystem root. */
	getParentDirectory(filePath: string): string;
	/** Returns the final path segment (e.g. "/a/b/c.ts" -> "c.ts", "/a/b" -> "b"). */
	getBaseName(filePath: string): string;
	/** Returns a POSIX-style relative import specifier from a directory to a file, always prefixed with "./" or "../". */
	getRelativePath(fromDirectoryPath: string, toFilePath: string): string;
	getWorkspaceRoots(): string[];
	logLine(message: string, logLevel?: LogLevel): void;
	/** Reveals the log/output view. Called only on total compile failure, not on individual fallback warnings. */
	revealOutputPanel(): void;
	getState(stateKey: string): string | undefined;
	setState(stateKey: string, stateValue: string): Promise<void>;
	resolveNodeModule(fromPackageJsonPath: string, moduleName: string): Promise<string | null>;
	/** Resolves a globally npm-installed package (e.g. a global `typescript` install). */
	resolveGlobalModulePath(moduleName: string): Promise<string | null>;
}
