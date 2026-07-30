import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";
import { stripJsonComments } from "../shared/jsonc.ts";

export type ResolvedTsconfig = {
	tsconfigExists: boolean;
	/**
	 * Absolute path to the directory containing the tsconfig.json that
	 * produced this result (or the workspace root, if none was found).
	 * outDir and paths are resolved relative to this, matching tsc's own
	 * semantics for nested tsconfig.json files.
	 */
	tsconfigDirectoryPath: string;
	erasableSyntaxOnly: boolean;
	moduleKind: string | undefined;
	outDir: string | undefined;
	include: string[] | undefined;
	/** Emit an external .js.map. Read as-is from tsconfig — nothing is implied if absent. */
	sourceMap: boolean;
	/** Emit a base64 sourcemap inline in the .js instead of a sibling .js.map. */
	inlineSourceMap: boolean;
	paths: Record<string, string[]> | undefined;
	/** compilerOptions.lib, uppercased for case-insensitive matching (e.g. "DOM", "WEBWORKER"). */
	lib: string[] | undefined;
};

function buildDefaultResolvedTsconfig(tsconfigDirectoryPath: string): ResolvedTsconfig {
	return {
		tsconfigExists: false,
		tsconfigDirectoryPath,
		erasableSyntaxOnly: false,
		moduleKind: undefined,
		outDir: undefined,
		include: undefined,
		sourceMap: false,
		inlineSourceMap: false,
		paths: undefined,
		lib: undefined,
	};
}

/**
 * Finds and parses the nearest tsconfig.json to a given source file,
 * walking upward from the file's directory and stopping at the workspace
 * root (never above it). Results are cached per tsconfig directory, plus a
 * second cache mapping "directory looked up" -> "tsconfig directory that
 * owns it", so repeated lookups for files in the same folder skip the
 * upward walk entirely after the first one.
 *
 * One TsconfigResolver instance per workspace root. Within a root, a
 * project can have any number of nested tsconfig.json files
 * (project-references style, e.g. packages/api/tsconfig.json and
 * packages/web/tsconfig.json) — each resolves independently, exactly like
 * tsc's own "look upward for the nearest tsconfig" behavior. A project with
 * a single tsconfig.json at the workspace root behaves identically to
 * before this existed — the walk just terminates on the first try.
 */
export class TsconfigResolver {
	private readonly host: IHost;
	private readonly workspaceRootPath: string;
	private readonly resolvedByTsconfigDirectory: Map<string, ResolvedTsconfig>;
	private readonly ownerDirectoryByLookupDirectory: Map<string, string>;

	constructor(host: IHost, workspaceRootPath: string) {
		this.host = host;
		this.workspaceRootPath = workspaceRootPath;
		this.resolvedByTsconfigDirectory = new Map();
		this.ownerDirectoryByLookupDirectory = new Map();
	}

	/** Resolves the tsconfig.json that applies to one specific source file (its nearest ancestor). */
	public async resolveForFile(sourceFilePath: string): Promise<ResolvedTsconfig> {
		const startingDirectory = this.host.getParentDirectory(sourceFilePath);
		const ownerDirectory = await this.findOwnerTsconfigDirectory(startingDirectory);
		return this.resolveTsconfigInDirectory(ownerDirectory);
	}

	/** Resolves the workspace root's own tsconfig.json — for root-level concerns (e.g. watchFolders fallback) that aren't tied to one file. */
	public async resolveForWorkspaceRoot(): Promise<ResolvedTsconfig> {
		return this.resolveTsconfigInDirectory(this.workspaceRootPath);
	}

	/** Resolves the tsconfig.json directly in a specific directory (no upward walk). Used when a caller has already discovered a tsconfig.json's location by other means (e.g. a glob search). */
	public async resolveForDirectory(directoryPath: string): Promise<ResolvedTsconfig> {
		return this.resolveTsconfigInDirectory(directoryPath);
	}

	/** Called when any tsconfig.json under this root changes. Clears every cached result. */
	public invalidateCache(): void {
		this.resolvedByTsconfigDirectory.clear();
		this.ownerDirectoryByLookupDirectory.clear();
	}

	private async findOwnerTsconfigDirectory(startingDirectory: string): Promise<string> {
		const cachedOwnerDirectory = this.ownerDirectoryByLookupDirectory.get(startingDirectory);
		if (cachedOwnerDirectory) return cachedOwnerDirectory;

		const visitedDirectories: string[] = [];
		let currentDirectory = startingDirectory;
		let ownerDirectory = this.workspaceRootPath; // falls back to the root if no tsconfig.json is found anywhere

		while (true) {
			visitedDirectories.push(currentDirectory);
			const tsconfigPath = this.host.join(currentDirectory, FILENAMES.TSCONFIG);
			if (await this.host.fileExists(tsconfigPath)) {
				ownerDirectory = currentDirectory;
				break;
			}

			const reachedWorkspaceRoot = currentDirectory === this.workspaceRootPath;
			if (reachedWorkspaceRoot) break;

			const parentDirectory = this.host.getParentDirectory(currentDirectory);
			const cannotGoHigher = parentDirectory === currentDirectory;
			if (cannotGoHigher) break;
			currentDirectory = parentDirectory;
		}

		for (const visitedDirectory of visitedDirectories)
			this.ownerDirectoryByLookupDirectory.set(visitedDirectory, ownerDirectory);
		return ownerDirectory;
	}

	private async resolveTsconfigInDirectory(tsconfigDirectoryPath: string): Promise<ResolvedTsconfig> {
		const cachedResult = this.resolvedByTsconfigDirectory.get(tsconfigDirectoryPath);
		if (cachedResult) return cachedResult;

		const tsconfigPath = this.host.join(tsconfigDirectoryPath, FILENAMES.TSCONFIG);
		const tsconfigExists = await this.host.fileExists(tsconfigPath);
		if (!tsconfigExists) {
			const defaultResult = buildDefaultResolvedTsconfig(tsconfigDirectoryPath);
			this.resolvedByTsconfigDirectory.set(tsconfigDirectoryPath, defaultResult);
			return defaultResult;
		}

		let result: ResolvedTsconfig;
		try {
			const rawContent = await this.host.readTextFile(tsconfigPath);
			const parsedConfig = JSON.parse(stripJsonComments(rawContent));
			const compilerOptions = parsedConfig?.compilerOptions ?? {};

			result = {
				tsconfigExists: true,
				tsconfigDirectoryPath,
				erasableSyntaxOnly: compilerOptions.erasableSyntaxOnly === true,
				moduleKind: typeof compilerOptions.module === "string" ? compilerOptions.module : undefined,
				outDir: typeof compilerOptions.outDir === "string" ? compilerOptions.outDir : undefined,
				include: Array.isArray(parsedConfig?.include) ? parsedConfig.include : undefined,
				sourceMap: compilerOptions.sourceMap === true,
				inlineSourceMap: compilerOptions.inlineSourceMap === true,
				paths: isPlainObject(compilerOptions.paths) ? compilerOptions.paths : undefined,
				lib: Array.isArray(compilerOptions.lib)
					? compilerOptions.lib.map((libEntry: unknown) => String(libEntry).toUpperCase())
					: undefined,
			};
		} catch (parseError) {
			this.host.logLine(
				`Failed to parse ${FILENAMES.TSCONFIG} at ${tsconfigPath}: ${(parseError as Error).message}`,
				"warning",
			);
			result = buildDefaultResolvedTsconfig(tsconfigDirectoryPath);
		}

		this.resolvedByTsconfigDirectory.set(tsconfigDirectoryPath, result);
		return result;
	}
}

function isPlainObject(value: unknown): value is Record<string, string[]> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
