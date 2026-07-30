import type { TsWatcher } from "../filesystem/ts-watcher.ts";

/**
 * Registered as compilets.watchTs. Autostart normally handles this
 * automatically on activation, so this command mainly matters for
 * workspaces that set "compilets.autoStart": false and want to opt in
 * for the current session without changing that setting. Safe to call
 * even if already watching -- TsWatcher.start() is idempotent.
 */
export async function runWatchCommand(watchersByRoot: TsWatcher[]): Promise<void> {
	for (const watcher of watchersByRoot) {
		await watcher.start();
	}
}
