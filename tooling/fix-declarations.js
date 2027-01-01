/*
	MIT License https://www.opensource.org/licenses/mit-license.php
*/
"use strict";

// TypeScript 7 writes the typedefs of a module with `export =` as top-level
// `export type` declarations, which TypeScript before 7 rejects (TS2309).
// This moves them into a namespace merged with the exported value, as
// TypeScript 6 wrote them, so the declarations work with every version.

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../types");

const EXPORT_ASSIGNMENT = /^export = (\w+);$/m;
const TYPE_EXPORT = /^export (type|interface) (\w+)/gm;
const VALUE_EXPORT = /^export \{ \w+ \};\n/gm;

/**
 * @param {string} directory a directory with declarations
 * @returns {string[]} the declaration files in it, recursively
 */
const findDeclarations = (directory) => {
	/** @type {string[]} */
	const files = [];
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			files.push(...findDeclarations(file));
		} else if (entry.name.endsWith(".d.ts")) {
			files.push(file);
		}
	}
	return files;
};

for (const file of findDeclarations(root)) {
	const source = fs.readFileSync(file, "utf8");
	const assignment = EXPORT_ASSIGNMENT.exec(source);
	if (assignment === null) continue;
	/** @type {string[]} */
	const names = [];
	const result = source
		.replace(VALUE_EXPORT, "")
		.replace(TYPE_EXPORT, (_match, kind, name) => {
			names.push(name);
			return `${kind} ${name}`;
		});
	fs.writeFileSync(
		file,
		names.length === 0
			? result
			: `${result}declare namespace ${assignment[1]} {\n\texport { ${names.join(", ")} };\n}\n`,
	);
}
