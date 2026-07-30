import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import type { TsWatcher } from "../filesystem/ts-watcher.ts";
import type { WorkspaceConfig } from "../config/workspace-config.ts";
import { COMMANDS } from "../shared/constants.ts";
import { runCompileCommand } from "./compile-command.ts";
import { runWatchCommand } from "./watch-command.ts";
import { runGenerateTsconfigCommand } from "./generate-tsconfig-command.ts";
import { runGenerateImportMapCommand } from "./generate-importmap-command.ts";
/** Wires every compilets.* command id (declared in package.json) to its implementation. */
export class CommandManager {
	private readonly host: IHost;
	private readonly watchersByRoot: TsWatcher[];
	private readonly workspaceConfigsByRoot: WorkspaceConfig[];

	constructor(host: IHost, watchersByRoot: TsWatcher[], workspaceConfigsByRoot: WorkspaceConfig[]) {
		this.host = host;
		this.watchersByRoot = watchersByRoot;
		this.workspaceConfigsByRoot = workspaceConfigsByRoot;
	}

	public registerAll(context: vscode.ExtensionContext): void {
		context.subscriptions.push(
			vscode.commands.registerCommand(COMMANDS.COMPILE, () => runCompileCommand(this.watchersByRoot)),
			vscode.commands.registerCommand(COMMANDS.WATCH, () => runWatchCommand(this.watchersByRoot)),
			vscode.commands.registerCommand(COMMANDS.GENERATE_TSCONFIG, () => runGenerateTsconfigCommand(this.host)),
			vscode.commands.registerCommand(COMMANDS.GENERATE_IMPORTMAP, () =>
				runGenerateImportMapCommand(this.host, this.workspaceConfigsByRoot),
			),
		);
	}
}
