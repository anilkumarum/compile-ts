/**
 * Strips // line comments and block comments so a .json-with-comments file
 * can be JSON.parsed. Must be string-aware: a naive regex misreads glob
 * patterns like "src/**\/*.js" as containing a /**\/ block comment, silently
 * corrupting the string value. This scans character by character instead,
 * tracking whether the cursor is inside a JSON string (respecting \" escapes)
 * and only treats // or /* as a comment start outside of one.
 */
export function stripJsonComments(sourceText: string): string {
	let outputText = "";
	let insideString = false;
	let cursorIndex = 0;

	while (cursorIndex < sourceText.length) {
		const currentChar = sourceText[cursorIndex];
		const nextChar = sourceText[cursorIndex + 1];

		if (insideString) {
			outputText += currentChar;
			if (currentChar === "\\") {
				outputText += nextChar ?? "";
				cursorIndex += 2;
				continue;
			}
			if (currentChar === '"') insideString = false;
			cursorIndex++;
			continue;
		}

		if (currentChar === '"') {
			insideString = true;
			outputText += currentChar;
			cursorIndex++;
			continue;
		}

		if (currentChar === "/" && nextChar === "/") {
			cursorIndex = skipPastLineEnd(sourceText, cursorIndex);
			continue;
		}

		if (currentChar === "/" && nextChar === "*") {
			cursorIndex = skipPastBlockCommentEnd(sourceText, cursorIndex);
			continue;
		}

		outputText += currentChar;
		cursorIndex++;
	}

	return outputText;
}

function skipPastLineEnd(sourceText: string, fromIndex: number): number {
	const nextNewlineIndex = sourceText.indexOf("\n", fromIndex);
	return nextNewlineIndex === -1 ? sourceText.length : nextNewlineIndex;
}

function skipPastBlockCommentEnd(sourceText: string, fromIndex: number): number {
	const closeIndex = sourceText.indexOf("*/", fromIndex + 2);
	return closeIndex === -1 ? sourceText.length : closeIndex + 2;
}
