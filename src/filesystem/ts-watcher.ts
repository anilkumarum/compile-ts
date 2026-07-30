import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { TypeScriptCompiler, CompileError } from "../compilation/typescript-compiler.ts";
import { TsconfigResolver } from "../compilation/tsconfig-resolver.ts";
import { resolveOutputFilePath, type OutputLocationSettings } from "../compilation/output-path-resolver.ts";
import { StatusBarManager } from "../ui/status-bar.ts";
import { DiagnosticsManager } from "../ui/diagnostics.ts";
import { FILE_EXTENSIONS, FILENAMES, SAVE_DEBOUNCE_MS } from "../shared/constants.ts";

/**
 * Watches one workspace root's watchFolders for .ts changes. One instance
 * per workspace root — that's what makes multi-root workspaces work,
 * since each root gets independently resolved watchFolders/tsconfig.
 *
 * Renames are not handled as a special case: VS Code's FileSystemWatcher
 * reports a rename as a delete of the old path plus a create of the new
 * one, and both of those are already handled (onDidDelete cleans up the
 * old output, onDidCreate compiles the new path).
 */
export class TsWatcher implements vscode.Disposable {
	private readonly host: IHost;
	private readonly workspaceRootPath: string;
	private readonly compiler: TypeScriptCompiler;
	private readonly tsconfigResolver: TsconfigResolver;
	private readonly statusBar: StatusBarManager;
	private readonly diagnostics: DiagnosticsManager;
	private readonly getWatchFolders: () => Promise<string[]>;
	private readonly getOutputLocationSettings: () => OutputLocationSettings;
	private readonly disposables: vscode.Disposable[];
	private readonly pendingDebounceHandles: Map<string, ReturnType<typeof setTimeout>>;
	private started: boolean;

	constructor(
		host: IHost,
		workspaceRootPath: string,
		compiler: TypeScriptCompiler,
		tsconfigResolver: TsconfigResolver,
		statusBar: StatusBarManager,
		diagnostics: DiagnosticsManager,
		getWatchFolders: () => Promise<string[]>,
		getOutputLocationSettings: () => OutputLocationSettings,
	) {
		this.host = host;
		this.workspaceRootPath = workspaceRootPath;
		this.compiler = compiler;
		this.tsconfigResolver = tsconfigResolver;
		this.statusBar = statusBar;
		this.diagnostics = diagnostics;
		this.getWatchFolders = getWatchFolders;
		this.getOutputLocationSettings = getOutputLocationSettings;
		this.disposables = [];
		this.pendingDebounceHandles = new Map();
		this.started = false;
	}

	public isStarted(): boolean {
		return this.started;
	}

	public async start(): Promise<void> {
		if (this.started) {
			this.host.logLine(`Already watching ${this.workspaceRootPath}.`, "info");
			return;
		}

		const pattern = await this.buildPattern();
		if (!pattern) return;
		this.started = true;

		await this.performStartupCheck(pattern);

		const fileSystemWatcher = vscode.workspace.createFileSystemWatcher(pattern);
		fileSystemWatcher.onDidChange((uri) => this.scheduleCompile(uri));
		fileSystemWatcher.onDidCreate((uri) => this.scheduleCompile(uri));
		fileSystemWatcher.onDidDelete((uri) => this.handleDelete(uri));
		this.disposables.push(fileSystemWatcher);

		// Two watchers: the workspace root's own tsconfig.json (which sits outside watchFolders, since
		// watchFolders are always subdirectories), plus any nested tsconfig.json files inside
		// watchFolders (project-references style). Scoped to watchFolders rather than "**/tsconfig.json"
		// across the whole root, since FileSystemWatcher patterns have no exclude argument the way
		// findFiles does and an unscoped pattern would also match every tsconfig.json inside node_modules.
		const rootTsconfigPattern = new vscode.RelativePattern(this.workspaceRootPath, FILENAMES.TSCONFIG);
		const rootTsconfigWatcher = vscode.workspace.createFileSystemWatcher(rootTsconfigPattern);
		const handleTsconfigChange = () => this.handleTsconfigChange();
		rootTsconfigWatcher.onDidChange(handleTsconfigChange);
		rootTsconfigWatcher.onDidCreate(handleTsconfigChange);
		rootTsconfigWatcher.onDidDelete(handleTsconfigChange);
		this.disposables.push(rootTsconfigWatcher);

		const watchFolders = await this.getWatchFolders();
		const nestedFolderGlob = watchFolders.length > 1 ? `{${watchFolders.join(",")}}` : watchFolders[0];
		const nestedTsconfigPattern = new vscode.RelativePattern(
			this.workspaceRootPath,
			`${nestedFolderGlob}/**/${FILENAMES.TSCONFIG}`,
		);
		const nestedTsconfigWatcher = vscode.workspace.createFileSystemWatcher(nestedTsconfigPattern);
		nestedTsconfigWatcher.onDidChange(handleTsconfigChange);
		nestedTsconfigWatcher.onDidCreate(handleTsconfigChange);
		nestedTsconfigWatcher.onDidDelete(handleTsconfigChange);
		this.disposables.push(nestedTsconfigWatcher);
	}

	/** Runs a staleness-aware compile pass without starting the live watcher. Used by the manual "Compile" command. */
	public async runFullCompile(): Promise<void> {
		const pattern = await this.buildPattern();
		pattern && (await this.performStartupCheck(pattern));
	}

	private async buildPattern(): Promise<vscode.RelativePattern | undefined> {
		const watchFolders = await this.getWatchFolders();
		if (watchFolders.length === 0) return undefined;

		const folderGlob = watchFolders.length > 1 ? `{${watchFolders.join(",")}}` : watchFolders[0];
		return new vscode.RelativePattern(this.workspaceRootPath, `${folderGlob}/**/*${FILE_EXTENSIONS.TYPESCRIPT}`);
	}

	private async handleTsconfigChange(): Promise<void> {
		this.tsconfigResolver.invalidateCache();
		this.host.logLine("tsconfig.json changed — re-checking watched files.", "info");
		const pattern = await this.buildPattern();
		pattern && (await this.performStartupCheck(pattern));
	}

	/**
	 * Compiles ONLY files whose output is missing or older than the source
	 * — a stateless mtime comparison against the real output file, rather
	 * than a persisted cache. This has no invalidation problem by
	 * construction: there's no cache to go stale when settings change.
	 */
	private async performStartupCheck(pattern: vscode.RelativePattern): Promise<void> {
		const allTsFiles = await vscode.workspace.findFiles(pattern, "**/node_modules/**");
		const tsFiles = allTsFiles.filter((uri) => !uri.fsPath.endsWith(FILE_EXTENSIONS.DECLARATION));
		if (tsFiles.length === 0) return;

		const staleFiles: vscode.Uri[] = [];
		for (const tsUri of tsFiles) {
			if (await this.isStale(tsUri)) staleFiles.push(tsUri);
		}
		if (staleFiles.length === 0) return;

		this.statusBar.setTsProcessing(staleFiles.length);
		for (const uri of staleFiles) {
			await this.compileOne(uri);
		}
		this.statusBar.setTsIdle();
	}

	private async isStale(tsUri: vscode.Uri): Promise<boolean> {
		const outputFilePath = await this.resolveOutputPath(tsUri.fsPath);
		try {
			const tsStat = await vscode.workspace.fs.stat(tsUri);
			const jsStat = await vscode.workspace.fs.stat(vscode.Uri.file(outputFilePath));
			return tsStat.mtime > jsStat.mtime;
		} catch {
			return true; // output missing entirely
		}
	}

	private async resolveOutputPath(sourceFilePath: string): Promise<string> {
		const resolvedTsconfig = await this.tsconfigResolver.resolveForFile(sourceFilePath);
		return resolveOutputFilePath(
			this.host,
			this.workspaceRootPath,
			sourceFilePath,
			resolvedTsconfig,
			this.getOutputLocationSettings(),
		);
	}

	private scheduleCompile(uri: vscode.Uri): void {
		const existingHandle = this.pendingDebounceHandles.get(uri.fsPath);
		existingHandle && clearTimeout(existingHandle);

		const debounceHandle = setTimeout(() => {
			this.pendingDebounceHandles.delete(uri.fsPath);
			this.compileOne(uri).catch(() => undefined);
		}, SAVE_DEBOUNCE_MS);

		this.pendingDebounceHandles.set(uri.fsPath, debounceHandle);
	}

	private async compileOne(uri: vscode.Uri): Promise<void> {
		this.statusBar.setTsProcessing(1);
		try {
			await this.compiler.compileFile(uri.fsPath);
			this.diagnostics.clear(uri.fsPath);
			this.statusBar.clearError();
		} catch (compileError) {
			if (compileError instanceof CompileError) this.diagnostics.reportCompileError(uri.fsPath, compileError);
			this.statusBar.setError("Compile failed");
		} finally {
			this.statusBar.setTsIdle();
		}
	}

	private async handleDelete(uri: vscode.Uri): Promise<void> {
		const debounceHandle = this.pendingDebounceHandles.get(uri.fsPath);
		debounceHandle && clearTimeout(debounceHandle);
		this.pendingDebounceHandles.delete(uri.fsPath);

		const outputFilePath = await this.resolveOutputPath(uri.fsPath);
		try {
			await this.host.deleteFile(outputFilePath);
		} catch {
			// output was never generated for this file — nothing to clean up
		}
		this.host.deleteFile(`${outputFilePath}.map`).catch(() => undefined);
		this.diagnostics.clear(uri.fsPath);
	}

	/** Stops watching but leaves this instance reusable — unlike dispose(), start() can be called again afterward. Used when autoStart is turned off live. */
	public stop(): void {
		if (!this.started) return;
		this.pendingDebounceHandles.forEach((handle) => clearTimeout(handle));
		this.pendingDebounceHandles.clear();
		this.disposables.forEach((disposable) => disposable.dispose());
		this.disposables.length = 0;
		this.started = false;
	}

	public dispose(): void {
		this.stop();
	}
}
