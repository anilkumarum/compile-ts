/** File extensions the compiler cares about. JSX/TSX is intentionally not supported. */
export const FILE_EXTENSIONS = {
	TYPESCRIPT: ".ts",
	JAVASCRIPT: ".js",
	DECLARATION: ".d.ts",
} as const;

/** Filenames looked up relative to a workspace root. */
export const FILENAMES = {
	TSCONFIG: "tsconfig.json",
	PACKAGE_JSON: "package.json",
	VSCODE_SETTINGS_DIR: ".vscode",
	VSCODE_SETTINGS_FILE: "settings.json",
	IMPORT_MAP: "importmap.json",
	INDEX_HTML: "index.html",
	MANIFEST_JSON: "manifest.json",
} as const;

/** VS Code configuration section + keys (compilets.*). */
export const CONFIGURATION = {
	SECTION: "compilets",
	WATCH_FOLDERS: "config.watchFolders",
	OUTPUT_LOCATION: "compiler.outputLocation",
	DEDICATED_OUTPUT_FOLDER: "dedicatedOutputFolder",
	HIDE_COMPILED_JS: "hideCompiledJsInExplorer",
	AUTO_START: "autoStart",
	IMPORTMAP_TARGET: "importMap.target",
	STATUS_BAR_VISIBILITY: "statusBar.visibility",
} as const;

/** Values allowed for compilets.statusBar.visibility. */
export const STATUS_BAR_VISIBILITY = {
	ALWAYS: "always",
	ON_ERROR_ONLY: "onErrorOnly",
} as const;

/** Values allowed for compilets.importMap.target. "auto" runs detection; the other two force a mode. */
export const IMPORTMAP_TARGET = {
	AUTO: "auto",
	BROWSER: "browser",
	NODEJS: "nodejs",
} as const;

/** Debounce window for save-triggered compiles, in milliseconds. */
export const SAVE_DEBOUNCE_MS = 1000;

/** Values allowed for compilets.compiler.outputLocation. */
export const OUTPUT_LOCATION = {
	SAME_FOLDER_AS_SOURCE: "sameFolderAsSource",
	SEPARATE_FOLDER: "separateFolder",
} as const;

/** Command ids contributed by package.json. */
export const COMMANDS = {
	COMPILE: "compilets.compileTs",
	WATCH: "compilets.watchTs",
	GENERATE_TSCONFIG: "compilets.generateTsconfig",
	GENERATE_IMPORTMAP: "compilets.generateImportMap",
} as const;

/** Namespaced workspaceState keys — avoids the old flat-key collision bug. */
export const STATE_KEYS = {
	/** "1" | "0" | absent (never checked yet this install). Cleared implicitly on every VS Code restart via a fresh in-memory check -- see esbuild-availability.ts. */
	ESBUILD_AVAILABLE: "compilets.state.esbuildAvailable",
} as const;

/** Output-panel / log severities. A const object instead of an enum. */
export const OUTPUT_LEVEL = {
	TRACE: "trace",
	DEBUG: "debug",
	INFO: "info",
	WARNING: "warning",
	ERROR: "error",
} as const;

/** Output directory name used for importmap.json (a project-level file, not per-source-file output). */
export const PATH_CONFIG = {
	OUT_DIR: "out",
} as const;
