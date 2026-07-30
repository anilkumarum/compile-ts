import * as vscode from "vscode";
import { CONFIGURATION, STATUS_BAR_VISIBILITY, FILE_EXTENSIONS } from "../shared/constants.ts";

type StatusBarState = "idle" | "processing" | "error";

/**
 * Owns the single compileTs status bar item. Two things gate whether it's
 * actually visible, independent of its internal state:
 *   1. The currently active editor must be a .ts file — the item hides
 *      entirely otherwise, so it doesn't linger while you're editing a
 *      README or a .css file.
 *   2. compilets.statusBar.visibility: "always" (default) shows processing/
 *      idle/error states normally; "onErrorOnly" only ever shows the item
 *      when there's an active error.
 */
export class StatusBarManager implements vscode.Disposable {
	private readonly statusBarItem: vscode.StatusBarItem;
	private readonly disposables: vscode.Disposable[];
	private pendingCompileCount: number;
	private currentState: StatusBarState;
	private hasHadActivity: boolean;

	constructor() {
		this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
		this.pendingCompileCount = 0;
		this.currentState = "idle";
		this.hasHadActivity = false;
		this.disposables = [vscode.window.onDidChangeActiveTextEditor(() => this.applyVisibility())];
	}

	public setTsProcessing(fileCount: number): void {
		this.pendingCompileCount += fileCount;
		this.currentState = "processing";
		this.hasHadActivity = true;
		this.statusBarItem.text = `$(sync~spin) compiling ${this.pendingCompileCount} file${this.pendingCompileCount === 1 ? "" : "s"}...`;
		this.applyVisibility();
	}

	public setTsIdle(): void {
		this.pendingCompileCount = 0;
		this.currentState = "idle";
		this.hasHadActivity = true;
		this.statusBarItem.text = `$(check) compiled`;
		this.applyVisibility();
		setTimeout(() => this.currentState === "idle" && this.statusBarItem.hide(), 3000);
	}

	public setError(errorMessage: string): void {
		this.currentState = "error";
		this.hasHadActivity = true;
		this.statusBarItem.text = `$(error) ${errorMessage}`;
		this.applyVisibility();
	}

	public clearError(): void {
		if (this.currentState !== "error") return;
		this.currentState = "idle";
		this.applyVisibility();
	}

	private applyVisibility(): void {
		if (!this.hasHadActivity || !isActiveEditorTypeScript()) {
			this.statusBarItem.hide();
			return;
		}

		const visibility = getVisibilitySetting();
		const shouldShow = visibility === STATUS_BAR_VISIBILITY.ON_ERROR_ONLY ? this.currentState === "error" : true;
		shouldShow ? this.statusBarItem.show() : this.statusBarItem.hide();
	}

	public dispose(): void {
		this.disposables.forEach((disposable) => disposable.dispose());
		this.statusBarItem.dispose();
	}
}

function isActiveEditorTypeScript(): boolean {
	const activeEditor = vscode.window.activeTextEditor;
	return !!activeEditor && activeEditor.document.uri.fsPath.endsWith(FILE_EXTENSIONS.TYPESCRIPT);
}

function getVisibilitySetting(): string {
	const activeUri = vscode.window.activeTextEditor?.document.uri;
	return vscode.workspace
		.getConfiguration(CONFIGURATION.SECTION, activeUri)
		.get<string>(CONFIGURATION.STATUS_BAR_VISIBILITY, STATUS_BAR_VISIBILITY.ALWAYS);
}
