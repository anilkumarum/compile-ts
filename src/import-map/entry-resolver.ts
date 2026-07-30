import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";

/**
 * Resolves a bare module specifier (e.g. "lodash", "@sveltejs/kit") to its
 * real on-disk entry file, using Node's own resolution algorithm via
 * createRequire (wrapped by IHost.resolveNodeModule) rather than
 * reimplementing package.json "main"/"exports" resolution by hand.
 */
export class EntryResolver {
	private readonly host: IHost;
	private readonly workspaceRootPath: string;

	constructor(host: IHost, workspaceRootPath: string) {
		this.host = host;
		this.workspaceRootPath = workspaceRootPath;
	}

	public async resolveEntryPath(moduleName: string): Promise<string | null> {
		const packageJsonPath = this.host.join(this.workspaceRootPath, FILENAMES.PACKAGE_JSON);
		return this.host.resolveNodeModule(packageJsonPath, moduleName);
	}
}
