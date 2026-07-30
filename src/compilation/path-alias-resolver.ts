import type { IHost } from "../host/ihost.ts";
import { FILE_EXTENSIONS } from "../shared/constants.ts";
import type { TsconfigResolver, ResolvedTsconfig } from "./tsconfig-resolver.ts";
import { resolveOutputFilePath, type OutputLocationSettings } from "./output-path-resolver.ts";

export type AliasMatch = {
	middleSegment: string;
	candidateTargetPatterns: string[];
};

/**
 * Rewrites tsconfig `paths` alias specifiers (e.g. "@utils/time.js") to a
 * relative import pointing at the alias target's actual *compiled output*
 * location (e.g. "../utils/time.js") — not just its source location, which
 * differ whenever compiler.outputLocation is "separateFolder", or when the
 * alias target lives under a different nested tsconfig.json than the file
 * doing the importing (each resolved independently via TsconfigResolver).
 *
 * Only specifiers matching a paths key are touched. Anything that matches
 * a key but can't be confirmed to point at a real file on disk is left
 * completely untouched (and logged) rather than guessed at — a wrong
 * rewrite would silently produce a broken import, which is worse than
 * leaving the original alias for the developer to notice and fix.
 *
 * Scoped to ESM `import`/`export ... from` specifiers only, matching
 * lexer-service's ESM-only parsing — alias resolution inside CJS
 * require() calls is not handled (aliases are primarily a
 * bundler-resolution concept, and the moduleResolution: "Bundler" style
 * tsconfig this targets is inherently ESM-oriented).
 */
export class PathAliasResolver {
	private readonly host: IHost;
	private readonly tsconfigResolver: TsconfigResolver;
	private readonly workspaceRootPath: string;
	private readonly getOutputLocationSettings: () => OutputLocationSettings;

	constructor(
		host: IHost,
		tsconfigResolver: TsconfigResolver,
		workspaceRootPath: string,
		getOutputLocationSettings: () => OutputLocationSettings,
	) {
		this.host = host;
		this.tsconfigResolver = tsconfigResolver;
		this.workspaceRootPath = workspaceRootPath;
		this.getOutputLocationSettings = getOutputLocationSettings;
	}

	/**
	 * Returns the rewritten specifier, or null if this specifier doesn't
	 * match any paths alias, or matches one but couldn't be confirmed
	 * against a real file (caller should leave the original specifier
	 * untouched in that case).
	 */
	public async resolveAliasSpecifier(
		specifierText: string,
		importingFileOutputPath: string,
		resolvedTsconfig: ResolvedTsconfig,
	): Promise<string | null> {
		if (!resolvedTsconfig.paths) return null;

		const aliasMatch = findAliasMatch(specifierText, resolvedTsconfig.paths);
		if (!aliasMatch) return null;

		const targetSourcePath = await this.findExistingTargetSource(aliasMatch, resolvedTsconfig.tsconfigDirectoryPath);
		if (!targetSourcePath) {
			this.host.logLine(`Could not resolve alias "${specifierText}" to a file on disk — left as-is.`, "warning");
			return null;
		}

		// Resolved independently: the alias target may live under a different nested tsconfig.json
		// than the file importing it, with its own outDir/paths.
		const targetTsconfig = await this.tsconfigResolver.resolveForFile(targetSourcePath);
		const targetOutputPath = resolveOutputFilePath(
			this.host,
			this.workspaceRootPath,
			targetSourcePath,
			targetTsconfig,
			this.getOutputLocationSettings(),
		);

		const importingOutputDirectory = this.host.getParentDirectory(importingFileOutputPath);
		return this.host.getRelativePath(importingOutputDirectory, targetOutputPath);
	}

	private async findExistingTargetSource(
		aliasMatch: AliasMatch,
		tsconfigDirectoryPath: string,
	): Promise<string | null> {
		for (const candidatePattern of aliasMatch.candidateTargetPatterns) {
			const candidateRelativePath = substituteWildcard(candidatePattern, aliasMatch.middleSegment);
			const candidateSourcePath = toSourceExtension(this.host.join(tsconfigDirectoryPath, candidateRelativePath));
			if (await this.host.fileExists(candidateSourcePath)) return candidateSourcePath;
		}
		return null;
	}
}

/** tsconfig paths keys have at most one "*"; the first matching key wins, same as tsc's own precedence. */
export function findAliasMatch(specifierText: string, paths: Record<string, string[]>): AliasMatch | null {
	for (const [aliasKey, targetPatterns] of Object.entries(paths)) {
		const wildcardIndex = aliasKey.indexOf("*");

		if (wildcardIndex === -1) {
			if (specifierText === aliasKey) return { middleSegment: "", candidateTargetPatterns: targetPatterns };
			continue;
		}

		const prefix = aliasKey.slice(0, wildcardIndex);
		const suffix = aliasKey.slice(wildcardIndex + 1);
		const matchesPrefix = specifierText.startsWith(prefix);
		const matchesSuffix = suffix === "" || specifierText.endsWith(suffix);
		const longEnough = specifierText.length >= prefix.length + suffix.length;
		if (!matchesPrefix || !matchesSuffix || !longEnough) continue;

		const middleSegment = specifierText.slice(prefix.length, specifierText.length - suffix.length);
		return { middleSegment, candidateTargetPatterns: targetPatterns };
	}
	return null;
}

function substituteWildcard(pattern: string, middleSegment: string): string {
	return pattern.includes("*") ? pattern.replace("*", middleSegment) : pattern;
}

/** Alias specifiers are hand-written with the compiled ".js" extension; the real source file on disk is ".ts". */
export function toSourceExtension(pathText: string): string {
	return pathText.endsWith(FILE_EXTENSIONS.JAVASCRIPT)
		? `${pathText.slice(0, -FILE_EXTENSIONS.JAVASCRIPT.length)}${FILE_EXTENSIONS.TYPESCRIPT}`
		: pathText;
}
