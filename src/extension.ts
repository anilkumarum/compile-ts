import * as vscode from "vscode";
import { VscodeHost } from "./host/vscode-host.ts";
import { OutputPanel } from "./ui/output-panel.ts";
import { StatusBarManager } from "./ui/status-bar.ts";
import { DiagnosticsManager } from "./ui/diagnostics.ts";
import { TsconfigResolver } from "./compilation/tsconfig-resolver.ts";
import { TypeScriptCompiler } from "./compilation/typescript-compiler.ts";
import { TsWatcher } from "./filesystem/ts-watcher.ts";
import { WorkspaceConfig } from "./config/workspace-config.ts";
import { CommandManager } from "./commands/command-manager.ts";
import { resolveAutoStartWithConsent } from "./config/autostart-consent-prompt.ts";
import { warmUpEsbuildAvailability } from "./compilation/esbuild-compiler.ts";
import { FILE_EXTENSIONS, CONFIGURATION } from "./shared/constants.ts";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const outputPanel = new OutputPanel();
	const host = new VscodeHost(context.workspaceState, outputPanel.getChannel());
	const statusBar = new StatusBarManager();
	const diagnostics = new DiagnosticsManager();

	const watchersByRoot: TsWatcher[] = [];
	const workspaceConfigsByRoot: WorkspaceConfig[] = [];
	for (const workspaceRootPath of host.getWorkspaceRoots()) {
		await warmUpEsbuildAvailability(host, workspaceRootPath);
		const tsconfigResolver = new TsconfigResolver(host, workspaceRootPath);
		const workspaceConfig = new WorkspaceConfig(host, workspaceRootPath, tsconfigResolver);
		workspaceConfigsByRoot.push(workspaceConfig);

		const compiler = new TypeScriptCompiler(host, workspaceRootPath, tsconfigResolver, () =>
			workspaceConfig.getOutputLocationSettings(),
		);

		const tsWatcher = new TsWatcher(
			host,
			workspaceRootPath,
			compiler,
			tsconfigResolver,
			statusBar,
			diagnostics,
			() => workspaceConfig.getWatchFolders(),
			() => workspaceConfig.getOutputLocationSettings(),
		);
		watchersByRoot.push(tsWatcher);

		await workspaceConfig.syncHideCompiledJsInExplorer();

		const hasTsFiles = await workspaceHasTsFiles(workspaceRootPath);
		const shouldAutoStart = await resolveAutoStartWithConsent(workspaceConfig, hasTsFiles);
		if (shouldAutoStart) await tsWatcher.start();

		context.subscriptions.push(watchAutoStartSetting(workspaceRootPath, workspaceConfig, tsWatcher));
	}

	const commandManager = new CommandManager(host, watchersByRoot, workspaceConfigsByRoot);
	commandManager.registerAll(context);

	context.subscriptions.push(outputPanel, statusBar, diagnostics, {
		dispose: () => watchersByRoot.forEach((watcher) => watcher.dispose()),
	});
}

export function deactivate(): void {
	// All disposables were registered via context.subscriptions in activate().
}

async function workspaceHasTsFiles(workspaceRootPath: string): Promise<boolean> {
	const pattern = new vscode.RelativePattern(workspaceRootPath, `**/*${FILE_EXTENSIONS.TYPESCRIPT}`);
	const matches = await vscode.workspace.findFiles(pattern, "**/node_modules/**", 1);
	return matches.length > 0;
}

/**
 * Reacts live to compilets.autoStart flipping, instead of requiring a
 * window reload. onDidChangeConfiguration + affectsConfiguration(section,
 * uri) is an in-process event VS Code already fires for every settings
 * change — no polling, no extra cost beyond the listener itself, and it's
 * the same class of mechanism the extension already relies on for
 * FileSystemWatcher. Scoped with affectsConfiguration's resource-uri
 * argument so a change to a *different* workspace root's autoStart
 * setting (in a multi-root workspace) doesn't trigger this root's check.
 *
 * Only reacts to autoStart itself. watchFolders, outputLocation, and the
 * rest are already read live via WorkspaceConfig's getters on every
 * compile — nothing needs to force-restart the watcher for those.
 */
function watchAutoStartSetting(
	workspaceRootPath: string,
	workspaceConfig: WorkspaceConfig,
	tsWatcher: TsWatcher,
): vscode.Disposable {
	const settingId = `${CONFIGURATION.SECTION}.${CONFIGURATION.AUTO_START}`;
	return vscode.workspace.onDidChangeConfiguration(async (event) => {
		if (!event.affectsConfiguration(settingId, vscode.Uri.file(workspaceRootPath))) return;

		const autoStartEnabled = workspaceConfig.getAutoStart();
		if (autoStartEnabled && !tsWatcher.isStarted()) await tsWatcher.start();
		else if (!autoStartEnabled && tsWatcher.isStarted()) tsWatcher.stop();
	});
}
