import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";
import { NODEJS_TSCONFIG_TEMPLATE, BROWSER_TSCONFIG_TEMPLATE } from "./tsconfig-templates.ts";

export async function runGenerateTsconfigCommand(host: IHost): Promise<void> {
	const workspaceRoots = host.getWorkspaceRoots();
	if (workspaceRoots.length === 0) {
		vscode.window.showErrorMessage("No workspace folder is open.");
		return;
	}

	const targetRoot = workspaceRoots.length === 1 ? workspaceRoots[0] : await pickWorkspaceRoot(workspaceRoots);
	if (!targetRoot) return;

	const targetKind = await vscode.window.showQuickPick(["Node.js", "Browser"], {
		placeHolder: "Which environment is this tsconfig.json for?",
	});
	if (!targetKind) return;

	const tsconfigPath = host.join(targetRoot, FILENAMES.TSCONFIG);
	const tsconfigAlreadyExists = await host.fileExists(tsconfigPath);
	if (tsconfigAlreadyExists) {
		const overwriteChoice = await vscode.window.showWarningMessage(
			`${FILENAMES.TSCONFIG} already exists in this folder. Overwrite it?`,
			{ modal: true },
			"Overwrite",
		);
		if (overwriteChoice !== "Overwrite") return;
	}

	const templateText = targetKind === "Node.js" ? NODEJS_TSCONFIG_TEMPLATE : BROWSER_TSCONFIG_TEMPLATE;
	await host.writeTextFile(tsconfigPath, templateText);
	host.logLine(`Generated ${tsconfigPath}`, "info");
	vscode.window.showInformationMessage(`Generated ${FILENAMES.TSCONFIG} (${targetKind}).`);
}

async function pickWorkspaceRoot(workspaceRoots: string[]): Promise<string | undefined> {
	return vscode.window.showQuickPick(workspaceRoots, { placeHolder: "Which workspace folder?" });
}
