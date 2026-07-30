import type { IHost } from "../host/ihost.ts";
import { FILENAMES, STATE_KEYS } from "../shared/constants.ts";

export class EsbuildNotInstalledError extends Error {
	constructor() {
		super(
			"esbuild is not installed. Run `npm install esbuild` in this project (or `npm install -g esbuild`) for full-TypeScript compilation (enums, parameter properties, namespaces, decorators).",
		);
		this.name = "EsbuildNotInstalledError";
	}
}

export type EsbuildCompileResult = {
	outputText: string;
	sourceMapText: string | undefined;
};

type EsbuildModule = any;

const cachedEsbuildModuleByRoot = new Map<string, EsbuildModule>();
/** true = confirmed resolvable, false = confirmed not found, absent = not probed yet this session. */
const availabilityCacheThisSession = new Map<string, boolean>();

/**
 * Probes once whether esbuild can be resolved for this workspace root
 * (locally or globally) and caches the result — in memory for the rest of
 * this session, and persisted via IHost.setState so a *future* activation
 * can short-circuit without a fresh check either. Call this once per
 * workspace root at extension activation, before any file gets compiled.
 *
 * Activation always re-probes fresh here rather than trusting an old
 * persisted value blindly — that's what makes the cache self-heal after a
 * user installs esbuild and restarts (or reloads) VS Code. What this
 * actually eliminates is re-probing (a resolve attempt plus a
 * `npm root -g` child process) on *every single file compile* within one
 * running session when esbuild isn't installed — that repeated,
 * unnecessary work was the real cost, not the one-time check itself.
 */
export async function warmUpEsbuildAvailability(host: IHost, workspaceRootPath: string): Promise<void> {
	const isAvailable = await probeEsbuildAvailability(host, workspaceRootPath);
	availabilityCacheThisSession.set(workspaceRootPath, isAvailable);
	await host.setState(buildAvailabilityStateKey(workspaceRootPath), isAvailable ? "1" : "0");
}
/**
 * Transforms TypeScript source to JavaScript via esbuild. Used as a
 * fallback when the source does not satisfy erasableSyntaxOnly and
 * therefore cannot go through Node's native stripTypeScriptTypes. esbuild
 * ships a platform-specific native binary, so it can't be bundled into the
 * extension itself — it's resolved at runtime, in this order:
 *   1. Relative to the *user's own workspace* (host.resolveNodeModule
 *      against their package.json) — this is what "npm install esbuild"
 *      in their project actually means at runtime. A bare `import("esbuild")`
 *      resolves relative to the extension's own install directory, not
 *      the open workspace, so it would never find this on its own.
 *   2. A bare `import("esbuild")` — only ever matters when running this
 *      extension unbundled from source during development.
 *   3. A global install, via IHost.resolveGlobalModulePath.
 * If none of those find it, Sucrase is used instead (see typescript-compiler.ts).
 *
 * Native stripTypeScriptTypes preserves original source positions 1:1 (it
 * blanks out type syntax rather than re-emitting), so it never needs a
 * sourcemap. esbuild's transform genuinely reshapes the text, so this is
 * one of the two strategies that can emit one, and only when tsconfig asks for it.
 */
export async function compileWithEsbuild(
	host: IHost,
	workspaceRootPath: string,
	sourceText: string,
	sourceFilePath: string,
	wantsSourceMap: boolean,
): Promise<EsbuildCompileResult> {
	const esbuildModule = await loadEsbuildModule(host, workspaceRootPath);
	if (!esbuildModule) throw new EsbuildNotInstalledError();

	const transformResult = await esbuildModule.transform(sourceText, {
		loader: "ts",
		sourcefile: sourceFilePath,
		format: "esm",
		target: "esnext",
		sourcemap: wantsSourceMap ? "external" : false,
	});

	return {
		outputText: transformResult.code,
		sourceMapText: wantsSourceMap ? transformResult.map : undefined,
	};
}

async function loadEsbuildModule(host: IHost, workspaceRootPath: string): Promise<EsbuildModule | undefined> {
	const cachedModule = cachedEsbuildModuleByRoot.get(workspaceRootPath);
	if (cachedModule) return cachedModule;

	const knownAvailability = readCachedAvailability(host, workspaceRootPath);
	if (knownAvailability === false) return undefined; // short-circuit -- skip all resolution attempts entirely

	const workspacePackageJsonPath = host.join(workspaceRootPath, FILENAMES.PACKAGE_JSON);
	const workspaceLocalPath = await host.resolveNodeModule(workspacePackageJsonPath, "esbuild");
	if (workspaceLocalPath) {
		try {
			const importedModule = await import(workspaceLocalPath);
			cachedEsbuildModuleByRoot.set(workspaceRootPath, importedModule);
			return importedModule;
		} catch {
			// Resolved a path but couldn't actually import it -- fall through to the remaining checks.
		}
	}

	const globalEsbuildPath = await host.resolveGlobalModulePath("esbuild");
	if (!globalEsbuildPath) return undefined;

	try {
		const importedModule = await import(globalEsbuildPath);
		cachedEsbuildModuleByRoot.set(workspaceRootPath, importedModule);
		return importedModule;
	} catch {
		return undefined;
	}
}

async function probeEsbuildAvailability(host: IHost, workspaceRootPath: string): Promise<boolean> {
	const workspacePackageJsonPath = host.join(workspaceRootPath, FILENAMES.PACKAGE_JSON);
	const localPath = await host.resolveNodeModule(workspacePackageJsonPath, "esbuild");
	if (localPath) return true;

	const globalPath = await host.resolveGlobalModulePath("esbuild");
	return globalPath !== null;
}

/** Reads the cached result without triggering a fresh probe — used by the per-file hot path. Falls back to the persisted value if warm-up hasn't run yet this session (defensive; shouldn't normally happen). */
function readCachedAvailability(host: IHost, workspaceRootPath: string): boolean | undefined {
	if (availabilityCacheThisSession.has(workspaceRootPath)) return availabilityCacheThisSession.get(workspaceRootPath);

	const persistedValue = host.getState(buildAvailabilityStateKey(workspaceRootPath));
	if (persistedValue === undefined) return undefined;

	const isAvailable = persistedValue === "1";
	availabilityCacheThisSession.set(workspaceRootPath, isAvailable);
	return isAvailable;
}

function buildAvailabilityStateKey(workspaceRootPath: string): string {
	return `${STATE_KEYS.ESBUILD_AVAILABLE}:${workspaceRootPath}`;
}
