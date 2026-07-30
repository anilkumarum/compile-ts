import * as vscode from "vscode";
import type { CompileError } from "../compilation/typescript-compiler.ts";

type EsbuildMessageLocation = {
	line: number;
	column: number;
	length: number;
};

type EsbuildFailureShape = {
	errors?: Array<{ text: string; location: EsbuildMessageLocation | null }>;
};

/**
 * Maps compile failures onto VS Code's Problems panel via a
 * DiagnosticCollection. Deliberately not a Problem Matcher — Problem
 * Matchers exist to regex-parse the stdout of an external process run as a
 * VS Code Task, and we call esbuild/native-strip as in-process library
 * functions that already return structured error data, so a
 * DiagnosticCollection is the more direct fit.
 */
export class DiagnosticsManager implements vscode.Disposable {
	private readonly diagnosticCollection: vscode.DiagnosticCollection;

	constructor() {
		this.diagnosticCollection = vscode.languages.createDiagnosticCollection("compilets");
	}

	public reportCompileError(sourceFilePath: string, compileError: CompileError): void {
		const diagnostic = this.buildDiagnostic(compileError.causeError);
		this.diagnosticCollection.set(vscode.Uri.file(sourceFilePath), [diagnostic]);
	}

	public clear(sourceFilePath: string): void {
		this.diagnosticCollection.delete(vscode.Uri.file(sourceFilePath));
	}

	public dispose(): void {
		this.diagnosticCollection.dispose();
	}

	private buildDiagnostic(causeError: Error): vscode.Diagnostic {
		const esbuildLocation = this.extractEsbuildLocation(causeError);
		const range = esbuildLocation
			? new vscode.Range(
					esbuildLocation.line - 1,
					esbuildLocation.column,
					esbuildLocation.line - 1,
					esbuildLocation.column + Math.max(esbuildLocation.length, 1),
				)
			: new vscode.Range(0, 0, 0, 1);

		return new vscode.Diagnostic(range, causeError.message, vscode.DiagnosticSeverity.Error);
	}

	/** esbuild's transform() rejects with `{ errors: Message[] }`; native-strip's SyntaxError has no such shape. */
	private extractEsbuildLocation(causeError: Error): EsbuildMessageLocation | null {
		const failureShape = causeError as unknown as EsbuildFailureShape;
		const firstError = failureShape.errors?.[0];
		return firstError?.location ?? null;
	}
}
