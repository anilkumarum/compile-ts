import { init as initEsModuleLexer, parse as parseEsModule } from "es-module-lexer";
import { init as initCjsModuleLexer, parse as parseCjsModule } from "cjs-module-lexer";

export type EsmImportSpecifierRange = {
	specifierText: string;
	startIndex: number;
	endIndex: number;
};

/**
 * Thin wrapper around es-module-lexer and cjs-module-lexer. Used both by
 * the compiler (to precisely rewrite relative .ts import specifiers to
 * .js, via real parse offsets instead of regex) and by the import-map
 * feature (to discover a file's imports/exports).
 */
export class LexerService {
	private initialized: boolean;

	constructor() {
		this.initialized = false;
	}

	private async ensureInit(): Promise<void> {
		if (this.initialized) return;
		// initEsModuleLexer is a Promise, initCjsModuleLexer is a function returning a Promise
		await Promise.all([initEsModuleLexer, initCjsModuleLexer()]);
		this.initialized = true;
	}

	/** Scans a CommonJS file and returns its named exports (e.g. ['Fragment', 'jsx']). */
	public async getCjsExports(sourceCode: string): Promise<string[]> {
		await this.ensureInit();
		try {
			return parseCjsModule(sourceCode).exports;
		} catch {
			// Parsing failed (syntax error, or the file is actually ESM). Caller falls back to default export.
			return [];
		}
	}

	/**
	 * Returns every static/dynamic import & export-from specifier in an ESM
	 * file, with the exact character offsets of the specifier text (not
	 * including the surrounding quotes) so callers can splice replacements
	 * in without disturbing anything else in the file.
	 */
	public async getEsmImportSpecifierRanges(sourceCode: string): Promise<EsmImportSpecifierRange[]> {
		await this.ensureInit();
		try {
			const [importRecords] = parseEsModule(sourceCode);
			return importRecords
				.filter((importRecord) => importRecord.n !== undefined)
				.map((importRecord) => ({
					specifierText: importRecord.n as string,
					startIndex: importRecord.s,
					endIndex: importRecord.e,
				}));
		} catch {
			return [];
		}
	}
}
