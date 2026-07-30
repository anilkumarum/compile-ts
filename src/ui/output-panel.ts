import * as vscode from "vscode";

/**
 * Thin wrapper around a VS Code OutputChannel. VscodeHost.logLine writes
 * through this; nothing else should touch vscode.window.createOutputChannel
 * directly, so there's exactly one channel for the whole extension.
 */
export class OutputPanel {
	private readonly channel: vscode.OutputChannel;

	constructor() {
		this.channel = vscode.window.createOutputChannel("CompileTs", "log");
	}

	public getChannel(): vscode.OutputChannel {
		return this.channel;
	}

	public dispose(): void {
		this.channel.dispose();
	}
}
