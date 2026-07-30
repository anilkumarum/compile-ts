import type { IHost } from "../host/ihost.ts";
import { PATH_CONFIG, FILENAMES } from "../shared/constants.ts";

type ImportMap = {
	imports: Record<string, string>;
};

/**
 * Reads/writes importmap.json and builds the "bare specifier -> local
 * vendor path" mapping used by the generated <script type="importmap">
 * tag. Construction is via the static create() factory rather than a
 * constructor, because the original version of this file kicked off an
 * unawaited async load() from inside its constructor — any caller that
 * constructed it and immediately called register()/getImportMap() could
 * race the disk read. create() makes that impossible by construction.
 */
export class DependencyRegistry {
	private readonly host: IHost;
	private readonly mapFilePath: string;
	private map: ImportMap;

	private constructor(host: IHost, mapFilePath: string, initialMap: ImportMap) {
		this.host = host;
		this.mapFilePath = mapFilePath;
		this.map = initialMap;
	}

	public static async create(host: IHost, workspaceRootPath: string): Promise<DependencyRegistry> {
		const mapFilePath = host.join(workspaceRootPath, PATH_CONFIG.OUT_DIR, FILENAMES.IMPORT_MAP);
		const initialMap = await DependencyRegistry.loadFromDisk(host, mapFilePath);
		return new DependencyRegistry(host, mapFilePath, initialMap);
	}

	private static async loadFromDisk(host: IHost, mapFilePath: string): Promise<ImportMap> {
		const mapFileExists = await host.fileExists(mapFilePath);
		if (!mapFileExists) return { imports: {} };

		try {
			const rawContent = await host.readTextFile(mapFilePath);
			return JSON.parse(rawContent);
		} catch {
			host.logLine("Failed to parse importmap.json, starting fresh.", "warning");
			return { imports: {} };
		}
	}

	/** Registers new bare-specifier imports. Returns true if anything new was added. */
	public register(specifiers: string[]): boolean {
		let hasChanges = false;

		for (const specifier of specifiers) {
			if (specifier.startsWith("/out/") || specifier.startsWith("./vendor/")) continue;
			if (this.map.imports[specifier]) continue;

			this.map.imports[specifier] = `./vendor/${toVendorFileName(specifier)}.js`;
			hasChanges = true;
		}

		return hasChanges;
	}

	public getImportMap(): Record<string, string> {
		return { ...this.map.imports };
	}

	public getAllDependencies(): string[] {
		return Object.keys(this.map.imports);
	}

	public async save(): Promise<void> {
		await this.host.writeTextFile(this.mapFilePath, JSON.stringify(this.map, null, 2));
	}
}

/** e.g. "@sveltejs/kit" -> "sveltejs-kit", "./utils.ts" -> never called (relative specifiers are filtered upstream). */
function toVendorFileName(specifier: string): string {
	let safeName = specifier.replace(/@/g, "").replace(/\//g, "-");
	if (safeName.endsWith(".js")) safeName = safeName.slice(0, -3);
	if (safeName.endsWith(".ts")) safeName = safeName.slice(0, -3);
	if (safeName.endsWith(".tsx")) safeName = safeName.slice(0, -4);
	return safeName;
}
