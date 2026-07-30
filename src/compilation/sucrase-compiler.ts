export class SucraseUnavailableError extends Error {
	public readonly causeError: Error;

	constructor(causeError: Error) {
		super(`Sucrase failed to compile: ${causeError.message}`);
		this.name = "SucraseUnavailableError";
		this.causeError = causeError;
	}
}

let transform;

export type SucraseCompileResult = {
	outputText: string;
	sourceMapText: string | undefined;
};

/**
 * Last-resort compile strategy, used only when esbuild isn't installed
 * locally or globally. Unlike esbuild, Sucrase is pure JavaScript with no
 * native binary, so it's bundled directly into the extension itself (a
 * regular dependency, not optional) — always available, no install step,
 * ever.
 *
 * Known gaps versus esbuild: `const enum` is compiled as a regular enum
 * (functionally correct, just not inlined the way real tsc does), and
 * decorators are not supported at all — Sucrase throws a parse error on
 * decorator syntax. Namespaces and regular enums are fully supported.
 *
 * Sucrase does emit a real sourcemap (RawSourceMap) via
 * sourceMapOptions.compiledFilename — it's JSON.stringify'd here into the
 * same string shape esbuild's external sourcemap output uses, so callers
 * don't need to know which strategy actually produced it.
 */
export async function compileWithSucrase(
	sourceText: string,
	sourceFilePath: string,
	outputFilePath: string,
	wantsSourceMap: boolean,
): Promise<SucraseCompileResult> {
	transform ??= (await import("sucrase")).transform;
	try {
		const transformResult = transform(sourceText, {
			transforms: ["typescript"],
			filePath: sourceFilePath,
		});
		return {
			outputText: transformResult.code,
			sourceMapText:
				wantsSourceMap && transformResult.sourceMap ? JSON.stringify(transformResult.sourceMap) : undefined,
		};
	} catch (transformError) {
		throw new SucraseUnavailableError(transformError as Error);
	}
}
