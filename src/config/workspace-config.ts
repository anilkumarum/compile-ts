import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { CONFIGURATION, OUTPUT_LOCATION, IMPORTMAP_TARGET } from "../shared/constants.ts";
import type { TsconfigResolver } from "../compilation/tsconfig-resolver.ts";
import type { OutputLocationSettings } from "../compilation/output-path-resolver.ts";

/**
 * Reads compilets.* VS Code settings for a single workspace root, merged
 * with that root's resolved tsconfig.json where relevant. watchFolders
 * falls back through: explicit setting -> tsconfig.include -> ["src"].
 */
export class WorkspaceConfig {
	private readonly host: IHost;
	private readonly workspaceRootPath: string;
	private readonly tsconfigResolver: TsconfigResolver;

	constructor(host: IHost, workspaceRootPath: string, tsconfigResolver: TsconfigResolver) {
		this.host = host;
		this.workspaceRootPath = workspaceRootPath;
		this.tsconfigResolver = tsconfigResolver;
	}

	private getConfiguration(): vscode.WorkspaceConfiguration {
		return vscode.workspace.getConfiguration(CONFIGURATION.SECTION, vscode.Uri.file(this.workspaceRootPath));
	}

	public getWorkspaceRootPath(): string {
		return this.workspaceRootPath;
	}

	public getTsconfigResolver(): TsconfigResolver {
		return this.tsconfigResolver;
	}

	public getImportMapTarget(): string {
		return this.getConfiguration().get<string>(CONFIGURATION.IMPORTMAP_TARGET, IMPORTMAP_TARGET.AUTO);
	}

	public async getWatchFolders(): Promise<string[]> {
		const configuredFolders = this.getConfiguration().get<string[]>(CONFIGURATION.WATCH_FOLDERS, []);
		if (configuredFolders.length > 0) return configuredFolders;

		const resolvedTsconfig = await this.tsconfigResolver.resolveForWorkspaceRoot();
		if (resolvedTsconfig.include && resolvedTsconfig.include.length > 0) {
			return resolvedTsconfig.include.map((includeEntry) => stripGlobSuffix(includeEntry));
		}

		return ["src"];
	}

	public getOutputLocationSettings(): OutputLocationSettings {
		return {
			outputLocation: this.getConfiguration().get<string>(
				CONFIGURATION.OUTPUT_LOCATION,
				OUTPUT_LOCATION.SAME_FOLDER_AS_SOURCE,
			),
			dedicatedOutputFolder: this.getConfiguration().get<string>(CONFIGURATION.DEDICATED_OUTPUT_FOLDER) || undefined,
		};
	}

	public getHideCompiledJsInExplorer(): boolean {
		return this.getConfiguration().get<boolean>(CONFIGURATION.HIDE_COMPILED_JS, false);
	}

	/** Defaults to true; a workspace can opt out via .vscode/settings.json -> "compilets.autoStart": false. */
	public getAutoStart(): boolean {
		return this.getConfiguration().get<boolean>(CONFIGURATION.AUTO_START, true);
	}

	/** True if autoStart has an explicit value at any level (workspace folder, workspace, or user/global) — not just the extension's own default. */
	public hasExplicitAutoStartSetting(): boolean {
		const inspected = this.getConfiguration().inspect<boolean>(CONFIGURATION.AUTO_START);
		return (
			inspected?.workspaceFolderValue !== undefined ||
			inspected?.workspaceValue !== undefined ||
			inspected?.globalValue !== undefined
		);
	}

	/** Persists the user's answer to the first-run consent prompt into this workspace folder's .vscode/settings.json. */
	public async setAutoStart(autoStartValue: boolean): Promise<void> {
		await this.getConfiguration().update(
			CONFIGURATION.AUTO_START,
			autoStartValue,
			vscode.ConfigurationTarget.WorkspaceFolder,
		);
	}

	/**
	 * Writes/removes "<watchFolder>/**\/*.js": true entries under
	 * files.exclude in this root's .vscode/settings.json, derived from the
	 * resolved watchFolders. Goes through VS Code's own configuration
	 * update() API rather than hand-rolling a JSON.parse/JSON.stringify
	 * round-trip — an earlier version of this method did that by hand and
	 * had two real bugs as a result: it crashed on an empty (but existing)
	 * settings.json, since JSON.parse("") throws; and despite the comment
	 * claiming otherwise, JSON.stringify-ing the whole file back out
	 * silently destroyed any comments the user had in it. update() is
	 * VS Code's own first-party mechanism for exactly this and has neither
	 * problem — it creates the file if missing and edits it surgically.
	 *
	 * Only actually calls update() when there's a real change to make.
	 * This matters more than it sounds like: calling update() on
	 * files.exclude at all -- even to write back an object identical to
	 * what's already effective -- makes VS Code materialize the full
	 * *merged* value (including built-in defaults like ".git", ".svn",
	 * "Thumbs.db") into this workspace folder's settings.json, since it
	 * has to preserve everything that was visible at that scope before the
	 * write. Reading only the workspaceFolderValue (not get(), which
	 * returns the already-merged-with-defaults value) is what lets this
	 * tell "genuinely nothing to change here" apart from "user has other
	 * files.exclude entries I need to merge with".
	 */
	public async syncHideCompiledJsInExplorer(): Promise<void> {
		const shouldHide = this.getHideCompiledJsInExplorer();
		const watchFolders = await this.getWatchFolders();

		const filesConfiguration = vscode.workspace.getConfiguration("files", vscode.Uri.file(this.workspaceRootPath));
		const inspected = filesConfiguration.inspect<Record<string, boolean>>("exclude");
		const existingWorkspaceFolderExclude = inspected?.workspaceFolderValue ?? {};
		const updatedExclude = { ...existingWorkspaceFolderExclude };

		let hasChange = false;
		for (const watchFolder of watchFolders) {
			const globKey = `${watchFolder}/**/*.js`;
			const alreadyPresent = globKey in updatedExclude;
			if (shouldHide && !alreadyPresent) {
				updatedExclude[globKey] = true;
				hasChange = true;
			} else if (!shouldHide && alreadyPresent) {
				delete updatedExclude[globKey];
				hasChange = true;
			}
		}

		if (!hasChange) return;
		await filesConfiguration.update("exclude", updatedExclude, vscode.ConfigurationTarget.WorkspaceFolder);
	}
}

function stripGlobSuffix(includeEntry: string): string {
	const globStartIndex = includeEntry.indexOf("*");
	if (globStartIndex === -1) return includeEntry;
	return includeEntry.slice(0, globStartIndex).replace(/\/$/, "");
}
