export const NODEJS_TSCONFIG_TEMPLATE = `{
	"compilerOptions": {
		"module": "NodeNext",
		"moduleResolution": "NodeNext",
		"target": "ES2022",
		"lib": ["ES2023"],
		"erasableSyntaxOnly": true,
		"verbatimModuleSyntax": true,
		"allowImportingTsExtensions": true,
		"isolatedModules": true,
		"checkJs": false,
		"noEmit": true,
		"strict": true,
		"noFallthroughCasesInSwitch": true,
		"noImplicitOverride": true,
		"esModuleInterop": true,
		"skipLibCheck": true,
		"forceConsistentCasingInFileNames": true,
		"resolveJsonModule": true

		// Opt-in stricter checks -- uncomment any you want enforced:
		// "noUnusedLocals": true,             // flags declared-but-unused local variables
		// "noUnusedParameters": true,         // flags declared-but-unused function parameters
		// "noUncheckedIndexedAccess": true,   // adds "| undefined" to indexed access, e.g. arr[i]
		// "exactOptionalPropertyTypes": true, // distinguishes "missing" from "explicitly undefined"
		// "allowUnreachableCode": false,
		// "allowUnusedLabels": false,
		// "sourceMap": true,                  // emit a .js.map next to each compiled file
		// "inlineSourceMap": true             // or embed the map inline instead (mutually exclusive with sourceMap)
	},
	"include": ["src/**/*"],
	"exclude": ["node_modules", "out", "client"]
}
`;

export const BROWSER_TSCONFIG_TEMPLATE = `{
	"compilerOptions": {
		"target": "ES2022",
		"lib": ["ES2023", "DOM", "DOM.Iterable"],
		"module": "ESNext",
		"moduleResolution": "Bundler",
		"strict": true,
		"noUnusedLocals": true,
		"noUnusedParameters": true,
		"noImplicitReturns": true,
		"noFallthroughCasesInSwitch": true,
		"noUncheckedIndexedAccess": true,
		"noImplicitOverride": true,
		"noEmit": true,
		"isolatedModules": true,
		"verbatimModuleSyntax": true,
		"allowImportingTsExtensions": true,
		"resolveJsonModule": true,
		"esModuleInterop": true,
		"skipLibCheck": true,
		"forceConsistentCasingInFileNames": true

		// Opt-in stricter checks -- uncomment any you want enforced:
		// "exactOptionalPropertyTypes": true,
		// "allowUnreachableCode": false,
		// "allowUnusedLabels": false,
		// "sourceMap": true,
		// "inlineSourceMap": true

		// Note: "jsx" is intentionally omitted -- this extension's compiler
		// does not support .tsx. If you need JSX, compile those files with
		// a separate bundler and point compilets' watchFolders elsewhere.
	},
	"include": ["src/**/*"]
}
`;
