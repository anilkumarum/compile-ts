import * as vscode from "vscode";
import type { WorkspaceConfig } from "./workspace-config.ts";

/**
 * First-run consent flow: if this workspace root has no explicit
 * compilets.autoStart value at any level (workspace folder, workspace, or
 * user/global settings) and it contains .ts files, ask before silently
 * starting to write .js files into the project. The answer is persisted
 * to this workspace folder's .vscode/settings.json, so the question is
 * only ever asked once per workspace.
 *
 * Dismissing the prompt (Escape / clicking away) does NOT persist a
 * choice and does NOT start watching this session — it's asked again
 * next time the workspace opens, rather than silently treated as "No".
 */
export async function resolveAutoStartWithConsent(
	workspaceConfig: WorkspaceConfig,
	workspaceHasTsFiles: boolean,
): Promise<boolean> {
	if (workspaceConfig.hasExplicitAutoStartSetting()) return workspaceConfig.getAutoStart();
	if (!workspaceHasTsFiles) return false;

	const choice = await vscode.window.showInformationMessage(
		"This workspace has TypeScript files. Auto-compile them with Compilets whenever you save?",
		"Yes, auto-compile",
		"No, I'll start manually",
	);

	if (choice === undefined) return false; // ask again next time -- nothing persisted, nothing started this session

	const autoStartChosen = choice === "Yes, auto-compile";
	await workspaceConfig.setAutoStart(autoStartChosen);
	return autoStartChosen;
}
