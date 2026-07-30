import * as vscode from "vscode";
import type { IHost } from "../host/ihost.ts";
import { FILENAMES } from "../shared/constants.ts";

const IMPORTMAP_BLOCK_PATTERN =
	/<!-- compilets: generated import map, do not hand-edit below -->\s*<script\s+type=["']importmap["']>[\s\S]*?<\/script>/i;
const LEGACY_SCRIPT_ONLY_PATTERN = /<script\s+type=["']importmap["']>[\s\S]*?<\/script>/i;

/**
 * Writes the <script type="importmap"> block into one HTML file, in this
 * priority order:
 *   1. The currently active editor, if it's an .html file — the user's
 *      focus is treated as an explicit signal of intent.
 *   2. <workspaceRoot>/src/index.html, then <workspaceRoot>/index.html.
 * Returns the file path written to, or null if neither applied (caller
 * still writes importmap.json either way, and should surface that no HTML
 * file was found).
 */
export async function writeImportMapToHtml(
	host: IHost,
	workspaceRootPath: string,
	importMap: Record<string, string>,
): Promise<string | null> {
	const targetPath = await pickTargetHtmlFile(host, workspaceRootPath);
	if (!targetPath) return null;

	const existingHtml = await host.readTextFile(targetPath);
	const importMapBlock = buildImportMapBlock(importMap);

	const updatedHtml = IMPORTMAP_BLOCK_PATTERN.test(existingHtml)
		? existingHtml.replace(IMPORTMAP_BLOCK_PATTERN, importMapBlock)
		: LEGACY_SCRIPT_ONLY_PATTERN.test(existingHtml)
			? existingHtml.replace(LEGACY_SCRIPT_ONLY_PATTERN, importMapBlock)
			: insertBeforeHeadClose(existingHtml, importMapBlock);

	await host.writeTextFile(targetPath, updatedHtml);
	return targetPath;
}

async function pickTargetHtmlFile(host: IHost, workspaceRootPath: string): Promise<string | null> {
	const activeEditorPath = vscode.window.activeTextEditor?.document.uri.fsPath;
	if (activeEditorPath?.toLowerCase().endsWith(".html")) return activeEditorPath;

	const candidatePaths = [
		host.join(workspaceRootPath, "src", FILENAMES.INDEX_HTML),
		host.join(workspaceRootPath, FILENAMES.INDEX_HTML),
	];
	for (const candidatePath of candidatePaths) {
		if (await host.fileExists(candidatePath)) return candidatePath;
	}
	return null;
}

function buildImportMapBlock(importMap: Record<string, string>): string {
	const importMapJson = JSON.stringify({ imports: importMap }, null, 2);
	return `<!-- compilets: generated import map, do not hand-edit below -->\n  <script type="importmap">\n${indent(importMapJson, "    ")}\n  </script>`;
}

function indent(text: string, prefix: string): string {
	return text
		.split("\n")
		.map((line) => `${prefix}${line}`)
		.join("\n");
}

function insertBeforeHeadClose(html: string, block: string): string {
	const headCloseIndex = html.search(/<\/head>/i);
	if (headCloseIndex === -1) return `${block}\n${html}`;
	return `${html.slice(0, headCloseIndex)}  ${block}\n${html.slice(headCloseIndex)}`;
}
