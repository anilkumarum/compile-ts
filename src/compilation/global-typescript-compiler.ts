import type { IHost } from "../host/ihost.ts";
import { STATE_KEYS } from "../shared/constants.ts";

export class GlobalTypescriptUnavailableError extends Error {
	constructor() {
		super("Global TypeScript not found. Run `npm i -g typescript`, or install esbuild locally instead.");
		this.name = "GlobalTypescriptUnavailableError";
	}
}

type TranspileModuleFunction = (sourceText: string, options: unknown) => { outputText: string };

let cachedTranspileModule: TranspileModuleFunction | undefined;

/**
 * Last-resort compile strategy: a globally-installed `typescript` package's
 * transpileModule. Opt-in only via compilets.compiler.useGlobalTypescriptFallback
 * — the whole point of the native-strip/esbuild pipeline is removing the
 * hard dependency on a global TypeScript install the old extension
 * required, so this only runs if the user explicitly re-enables it.
 */
export async function compileWithGlobalTypescript(host: IHost, sourceText: string): Promise<string> {
	const transpileModule = await loadTranspileModule(host);
	// module: 199 = ESNext (matches ModuleKind.ESNext from the old config.ts)
	const result = transpileModule(sourceText, { compilerOptions: { module: 199 } });
	if (!result.outputText) throw new Error("Global TypeScript produced no output.");
	return result.outputText;
}

async function loadTranspileModule(host: IHost): Promise<TranspileModuleFunction> {
	if (cachedTranspileModule) return cachedTranspileModule;

	const cachedPath = host.getState(STATE_KEYS.TS_MODULE_PATH);
	const typescriptPath = cachedPath ?? (await host.resolveGlobalModulePath("typescript"));
	if (!typescriptPath) throw new GlobalTypescriptUnavailableError();

	await host.setState(STATE_KEYS.TS_MODULE_PATH, typescriptPath);
	const typescriptModule = await import(typescriptPath);
	cachedTranspileModule = typescriptModule.transpileModule;
	return cachedTranspileModule as TranspileModuleFunction;
}
