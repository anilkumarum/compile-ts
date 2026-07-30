import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";

/**
 * Checked only when running compilets.generateImportMap, not anywhere
 * else in the extension. A manifest.json at the workspace root is treated
 * as a strong signal this is a browser extension: Manifest V3's default
 * content-security-policy for extension pages is "script-src 'self'",
 * which blocks inline <script> content entirely — including
 * <script type="importmap">, since Chrome does not carve out an exception
 * for import maps under that policy. There is no CSP directive that
 * re-enables it for extension pages, so writing one would silently fail
 * at runtime rather than just needing a tweak.
 */
export async function isChromeExtensionProject(host: IHost, workspaceRootPath: string): Promise<boolean> {
	const manifestPath = host.join(workspaceRootPath, FILENAMES.MANIFEST_JSON);
	return host.fileExists(manifestPath);
}
