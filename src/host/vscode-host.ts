import * as vscode from "vscode";
import {
	join as pathJoin,
	dirname as pathDirname,
	relative as pathRelative,
	basename as pathBasename,
} from "node:path";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { exec } from "node:child_process";
import { access, constants as fsConstants } from "node:fs/promises";
import { toImportSpecifier } from "../shared/path-utils.ts";
import type { IHost, LogLevel } from "./ihost.ts";

const execAsync = promisify(exec);

/**
 * VS Code implementation of IHost, backed by vscode.workspace.fs for file
 * I/O (works over remote/virtual filesystems, unlike node:fs directly) and
 * workspaceState for the small amount of persisted state still needed
 * (currently just the cached global TypeScript module path).
 */
export class VscodeHost implements IHost {
	private readonly workspaceState: vscode.Memento;
	private readonly outputChannel: vscode.OutputChannel;
	private textDecorder: TextDecoder;
	private textEncoder: TextEncoder;

	constructor(workspaceState: vscode.Memento, outputChannel: vscode.OutputChannel) {
		this.workspaceState = workspaceState;
		this.outputChannel = outputChannel;
		this.textDecorder = new TextDecoder();
		this.textEncoder = new TextEncoder();
	}

	public async fileExists(filePath: string): Promise<boolean> {
		try {
			await vscode.workspace.fs.stat(vscode.Uri.file(filePath));
			return true;
		} catch {
			return false;
		}
	}

	public async readTextFile(filePath: string): Promise<string> {
		const fileBytes = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
		return this.textDecorder.decode(fileBytes);
	}

	public async writeTextFile(filePath: string, contents: string): Promise<void> {
		const fileBytes = this.textEncoder.encode(contents);
		await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), fileBytes);
	}

	public async deleteFile(filePath: string): Promise<void> {
		await vscode.workspace.fs.delete(vscode.Uri.file(filePath));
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
		const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
		return workspaceFolders.map((workspaceFolder) => workspaceFolder.uri.fsPath);
	}

	public logLine(message: string, logLevel: LogLevel = "info"): void {
		this.outputChannel.appendLine(`[${logLevel}] ${message}`);
	}

	/** Reveals the output panel. Called only on a genuine CompileError (every strategy failed), not on individual warning-level fallback messages. */
	public revealOutputPanel(): void {
		this.outputChannel.show(true);
	}

	public getState(stateKey: string): string | undefined {
		return this.workspaceState.get(stateKey);
	}

	public async setState(stateKey: string, stateValue: string): Promise<void> {
		await this.workspaceState.update(stateKey, stateValue);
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
