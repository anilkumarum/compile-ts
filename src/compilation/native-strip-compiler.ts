import { stripTypeScriptTypes } from "node:module";

/**
 * Thrown when native type-stripping fails, so callers can distinguish
 * "try esbuild instead" from a genuine source-code error.
 */
export class NativeStripUnavailableError extends Error {
	public readonly causeError: Error;

	constructor(causeError: Error) {
		super(`Native stripTypeScriptTypes failed: ${causeError.message}`);
		this.name = "NativeStripUnavailableError";
		this.causeError = causeError;
	}
}

/**
 * Transforms TypeScript source to JavaScript using Node's built-in
 * stripTypeScriptTypes. Requires the source to already satisfy
 * erasableSyntaxOnly (no enums, no parameter properties, no namespaces).
 */
export function compileWithNativeStrip(sourceText: string): string {
	try {
		return stripTypeScriptTypes(sourceText, { mode: "transform" });
	} catch (transformError) {
		throw new NativeStripUnavailableError(transformError as Error);
	}
}
