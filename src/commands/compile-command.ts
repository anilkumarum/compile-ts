import type { TsWatcher } from "../filesystem/ts-watcher.ts";

/**
 * Registered as compilets.compileTs. Runs a staleness-aware compile pass
 * across every watched folder in every workspace root (files whose output
 * is missing or older than the source) -- it does not force-recompile
 * files that are already up to date.
 */
export async function runCompileCommand(watchersByRoot: TsWatcher[]): Promise<void> {
	for (const watcher of watchersByRoot) {
		await watcher.runFullCompile();
	}
}
