import { access, readFile, writeFile, unlink, constants as fsConstants } from "node:fs/promises";
import {
	join as pathJoin,
	dirname as pathDirname,
	relative as pathRelative,
	basename as pathBasename,
} from "node:path";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { exec } from "node:child_process";
import type { IHost, LogLevel } from "./ihost.ts";
import { toImportSpecifier } from "../shared/path-utils.ts";

const execAsync = promisify(exec);

/**
 * Plain Node.js implementation of IHost, with zero VS Code dependency.
 * Used for unit tests of compilation/ and import-map/ logic, and for any
 * future standalone CLI usage of the compiler core.
 */
export class NodeHost implements IHost {
	private readonly workspaceRoots: string[];
	private readonly stateStore: Map<string, string>;

	constructor(workspaceRoots: string[]) {
		this.workspaceRoots = workspaceRoots;
		this.stateStore = new Map();
	}

	public async fileExists(filePath: string): Promise<boolean> {
		try {
			await access(filePath, fsConstants.F_OK);
			return true;
		} catch {
			return false;
		}
	}

	public async readTextFile(filePath: string): Promise<string> {
		return readFile(filePath, { encoding: "utf8" });
	}

	public async writeTextFile(filePath: string, contents: string): Promise<void> {
		await writeFile(filePath, contents, { encoding: "utf8" });
	}

	public async deleteFile(filePath: string): Promise<void> {
		await unlink(filePath);
	}

	public join(...pathSegments: string[]): string {
		return pathJoin(...pathSegments);
	}

	public getParentDirectory(filePath: string): string {
		return pathDirname(filePath);
	}

	public getRelativePath(fromDirectoryPath: string, toFilePath: string): string {
		return toImportSpecifier(pathRelative(fromDirectoryPath, toFilePath));
	}

	public getBaseName(filePath: string): string {
		return pathBasename(filePath);
	}

	public getWorkspaceRoots(): string[] {
		return this.workspaceRoots;
	}

	public logLine(message: string, logLevel: LogLevel = "info"): void {
		console.log(`[${logLevel}] ${message}`);
	}
	/** No-op — NodeHost has no output panel (used for tests/CLI usage outside VS Code). */
	public revealOutputPanel(): void {}
	public getState(stateKey: string): string | undefined {
		return this.stateStore.get(stateKey);
	}

	public async setState(stateKey: string, stateValue: string): Promise<void> {
		this.stateStore.set(stateKey, stateValue);
	}

	public async resolveNodeModule(fromPackageJsonPath: string, moduleName: string): Promise<string | null> {
		try {
			const requireFunction = createRequire(fromPackageJsonPath);
			return requireFunction.resolve(moduleName);
		} catch {
			return null;
		}
	}

	public async resolveGlobalModulePath(moduleName: string): Promise<string | null> {
		try {
			const { stdout } = await execAsync("npm root -g");
			const globalNodeModulesPath = stdout.trimEnd();
			const syntheticRequireBase = pathJoin(globalNodeModulesPath, "package.json");
			const requireFunction = createRequire(syntheticRequireBase);
			return requireFunction.resolve(moduleName);
		} catch {
			return null;
		}
	}
}
