import type { IHost } from "../host/ihost.ts";
import { FILE_EXTENSIONS } from "../shared/constants.ts";
import { toWorkspaceDisplayPath } from "../shared/path-utils.ts";
import { LexerService } from "../import-map/lexer-service.ts";
import { TsconfigResolver, type ResolvedTsconfig } from "./tsconfig-resolver.ts";
import { compileWithNativeStrip, NativeStripUnavailableError } from "./native-strip-compiler.ts";
import { compileWithEsbuild, EsbuildNotInstalledError, type EsbuildCompileResult } from "./esbuild-compiler.ts";
import { compileWithSucrase, SucraseUnavailableError } from "./sucrase-compiler.ts";
import { resolveOutputFilePath, type OutputLocationSettings } from "./output-path-resolver.ts";
import { PathAliasResolver } from "./path-alias-resolver.ts";

export class CompileError extends Error {
	public readonly sourceFilePath: string;
	public readonly causeError: Error;

	constructor(sourceFilePath: string, causeError: Error) {
		super(`Failed to compile ${sourceFilePath}: ${causeError.message}`);
		this.name = "CompileError";
		this.sourceFilePath = sourceFilePath;
		this.causeError = causeError;
	}
}

type TransformResult = {
	outputText: string;
	sourceMapText: string | undefined;
};

/**
 * Compiles a single .ts file to a .js file (placement decided by
 * output-path-resolver). Strategy, in order:
 *   1. Native stripTypeScriptTypes, when tsconfig declares
 *      erasableSyntaxOnly and no sourcemap was requested — fastest, zero
 *      dependencies.
 *   2. esbuild, otherwise, or as a safety net if native stripping throws —
 *      checked both as a local install and (if not found locally) a
 *      global one, since it's a native binary that can't be bundled with
 *      the extension itself.
 *   3. Sucrase, bundled directly into the extension (pure JS, no native
 *      binary, so this is always available with no install step) — used
 *      only when esbuild genuinely isn't found anywhere. Handles
 *      namespaces and enums; does not support decorators.
 *
 * One TypeScriptCompiler is paired with one TsconfigResolver per workspace
 * root, constructed together — that pairing is what gives multi-root
 * workspaces independently-resolved compile config without this class
 * needing to know about workspace roots itself.
 */
export class TypeScriptCompiler {
	private readonly host: IHost;
	private readonly workspaceRootPath: string;
	private readonly tsconfigResolver: TsconfigResolver;
	private readonly lexerService: LexerService;
	private readonly pathAliasResolver: PathAliasResolver;
	private readonly getOutputLocationSettings: () => OutputLocationSettings;

	constructor(
		host: IHost,
		workspaceRootPath: string,
		tsconfigResolver: TsconfigResolver,
		getOutputLocationSettings: () => OutputLocationSettings,
	) {
		this.host = host;
		this.workspaceRootPath = workspaceRootPath;
		this.tsconfigResolver = tsconfigResolver;
		this.lexerService = new LexerService();
		this.pathAliasResolver = new PathAliasResolver(
			host,
			tsconfigResolver,
			workspaceRootPath,
			getOutputLocationSettings,
		);
		this.getOutputLocationSettings = getOutputLocationSettings;
	}

	/** Returns the output file path, or the input path unchanged if it was skipped. */
	public async compileFile(sourceFilePath: string): Promise<string> {
		if (sourceFilePath.endsWith(FILE_EXTENSIONS.DECLARATION)) return sourceFilePath;
		if (!sourceFilePath.endsWith(FILE_EXTENSIONS.TYPESCRIPT)) return sourceFilePath;

		const displayPath = toWorkspaceDisplayPath(this.host, this.workspaceRootPath, sourceFilePath);
		const resolvedTsconfig = await this.tsconfigResolver.resolveForFile(sourceFilePath);
		const outputFilePath = resolveOutputFilePath(
			this.host,
			this.workspaceRootPath,
			sourceFilePath,
			resolvedTsconfig,
			this.getOutputLocationSettings(),
		);

		try {
			const sourceText = await this.host.readTextFile(sourceFilePath);
			const transformResult = await this.transform(
				sourceText,
				sourceFilePath,
				displayPath,
				outputFilePath,
				resolvedTsconfig,
			);
			const runnableText = await this.rewriteImportSpecifiers(
				transformResult.outputText,
				outputFilePath,
				resolvedTsconfig,
			);
			await this.writeCompiledOutput(outputFilePath, runnableText, transformResult.sourceMapText, resolvedTsconfig);
			this.host.logLine(`Compiled: ${displayPath}`, "info");
			return outputFilePath;
		} catch (transformError) {
			this.host.logLine(`Error compiling ${displayPath}: ${(transformError as Error).message}`, "error");
			this.host.revealOutputPanel();
			throw new CompileError(sourceFilePath, transformError as Error);
		}
	}

	private async transform(
		sourceText: string,
		sourceFilePath: string,
		displayPath: string,
		outputFilePath: string,
		resolvedTsconfig: ResolvedTsconfig,
	): Promise<TransformResult> {
		const wantsSourceMap = resolvedTsconfig.sourceMap || resolvedTsconfig.inlineSourceMap;

		// Native strip preserves source positions 1:1, so it never emits a sourcemap -- but tsconfig is the
		// single source of truth, so an explicit "sourceMap": true must not be silently dropped just because
		// native-strip doesn't personally need one. If a map was requested, esbuild is used instead, even
		// when erasableSyntaxOnly is set.
		if (resolvedTsconfig.erasableSyntaxOnly && !wantsSourceMap) {
			try {
				return { outputText: compileWithNativeStrip(sourceText), sourceMapText: undefined };
			} catch (nativeError) {
				if (!(nativeError instanceof NativeStripUnavailableError)) throw nativeError;
				this.host.logLine(`Native strip failed for ${displayPath}, falling back to esbuild.`, "warning");
			}
		}

		try {
			const esbuildResult: EsbuildCompileResult = await compileWithEsbuild(
				this.host,
				this.workspaceRootPath,
				sourceText,
				sourceFilePath,
				wantsSourceMap,
			);
			return esbuildResult;
		} catch (esbuildError) {
			if (!(esbuildError instanceof EsbuildNotInstalledError)) throw esbuildError;

			this.host.logLine(`esbuild unavailable, falling back to Sucrase for ${displayPath}.`, "warning");
			try {
				return await compileWithSucrase(sourceText, sourceFilePath, outputFilePath, wantsSourceMap);
			} catch (sucraseError) {
				if (!(sucraseError instanceof SucraseUnavailableError)) throw sucraseError;
				throw esbuildError; // neither strategy could compile this file -- surface the original esbuild error
			}
		}
	}

	/**
	 * Rewrites two kinds of ESM import/export/dynamic-import specifiers,
	 * using real parse offsets from es-module-lexer (handles multi-line
	 * imports, export-from, type-only imports, import attributes — none of
	 * which a regex can reliably distinguish):
	 *   1. relative ".ts" specifiers -> ".js" (e.g. "./foo.ts" -> "./foo.js")
	 *   2. tsconfig `paths` alias specifiers -> a relative import pointing
	 *      at the target's actual compiled output location (e.g.
	 *      "@utils/time.js" -> "../utils/time.js"), via PathAliasResolver
	 *
	 * require() calls are handled separately, by regex — see the comment
	 * on the require() replace below for why cjs-module-lexer doesn't
	 * apply there. Alias resolution is not attempted for require() calls;
	 * see PathAliasResolver's class comment for that scoping decision.
	 */
	private async rewriteImportSpecifiers(
		compiledText: string,
		outputFilePath: string,
		resolvedTsconfig: ResolvedTsconfig,
	): Promise<string> {
		const specifierRanges = await this.lexerService.getEsmImportSpecifierRanges(compiledText);
		const rangesToRewrite: Array<{ startIndex: number; endIndex: number; newSpecifierText: string }> = [];

		for (const range of specifierRanges) {
			if (isRelativeTsSpecifier(range.specifierText)) {
				rangesToRewrite.push({
					startIndex: range.startIndex,
					endIndex: range.endIndex,
					newSpecifierText: range.specifierText.replace(/\.ts$/, ".js"),
				});
				continue;
			}

			const aliasRewrite = await this.pathAliasResolver.resolveAliasSpecifier(
				range.specifierText,
				outputFilePath,
				resolvedTsconfig,
			);
			if (aliasRewrite) {
				rangesToRewrite.push({
					startIndex: range.startIndex,
					endIndex: range.endIndex,
					newSpecifierText: aliasRewrite,
				});
			}
		}

		rangesToRewrite.sort((first, second) => second.startIndex - first.startIndex); // splice from the end so earlier offsets stay valid

		let rewrittenText = compiledText;
		for (const rewrite of rangesToRewrite) {
			rewrittenText =
				rewrittenText.slice(0, rewrite.startIndex) + rewrite.newSpecifierText + rewrittenText.slice(rewrite.endIndex);
		}

		return rewrittenText.replace(
			// cjs-module-lexer's parse() returns named exports/reexports for building an ESM shim over a CJS
			// module — it does not enumerate require() call sites with source offsets the way es-module-lexer's
			// import records do for `import`, so there's no lexer-based equivalent for this rewrite. require()'s
			// shape is narrow (single string-literal argument, no multiline/dynamic variants worth handling here),
			// so a targeted regex is proportionate rather than pulling in a full parser (e.g. acorn) for it.
			/(require\s*\(\s*["'])(\.[^"']+)\.ts(["'])/g,
			(_match, prefix: string, specifierPath: string, suffix: string) => `${prefix}${specifierPath}.js${suffix}`,
		);
	}

	private async writeCompiledOutput(
		outputFilePath: string,
		outputText: string,
		sourceMapText: string | undefined,
		resolvedTsconfig: ResolvedTsconfig,
	): Promise<void> {
		if (!sourceMapText) {
			await this.host.writeTextFile(outputFilePath, outputText);
			return;
		}

		if (resolvedTsconfig.inlineSourceMap) {
			// Fine for typical file-level sourcemaps; extremely large maps could hit call-stack limits on the spread.
			const sourceMapBytes = new TextEncoder().encode(sourceMapText);
			const binaryString = String.fromCharCode(...sourceMapBytes);
			const base64Map = btoa(binaryString);
			await this.host.writeTextFile(
				outputFilePath,
				`${outputText}\n//# sourceMappingURL=data:application/json;base64,${base64Map}\n`,
			);
			return;
		}

		const mapFilePath = `${outputFilePath}.map`;
		const mapFileName = mapFilePath.split(/[/\\]/).pop() ?? mapFilePath;
		await this.host.writeTextFile(outputFilePath, `${outputText}\n//# sourceMappingURL=${mapFileName}\n`);
		await this.host.writeTextFile(mapFilePath, sourceMapText);
	}
}

function isRelativeTsSpecifier(specifierText: string): boolean {
	return specifierText.startsWith(".") && specifierText.endsWith(FILE_EXTENSIONS.TYPESCRIPT);
}
