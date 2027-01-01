import { defineConfig } from "eslint/config";
import config from "eslint-config-webpack";

export default defineConfig([
	{
		extends: [config],
		rules: {
			// TODO remove in the next major release
			"no-implicit-coercion": ["error", { number: false }],

			"id-length": [
				"error",
				{
					min: 2,
					max: Number.POSITIVE_INFINITY,
					properties: "never",
					exceptions: [
						// Watcher
						"w",
						// jQuery
						"$",
						// Loops
						"i",
						"j",
						"k",
						"v",
						"m",
						"n",
						"t",
						// Left and right
						"l",
						"r",
						// Lodash
						"_",
						// Comparison
						"a",
						"b",
					],
				},
			],
			"n/prefer-node-protocol": "off",
			// `@typedef` aliases are exported in the generated declarations,
			// `@import` ones are not: switching would remove public types
			"webpack/prefer-import-tag": "off",
		},
	},
	{
		// eslint-config-webpack relaxes these for tests only with Jest installed
		files: ["test/**/*"],
		rules: {
			"id-length": "off",
			camelcase: "off",
			"no-console": "off",
			"no-eval": "off",
			"no-control-regex": "off",
			"n/no-unsupported-features/es-builtins": "off",
			"n/no-unsupported-features/es-syntax": "off",
			"n/no-unsupported-features/node-builtins": "off",
			"n/no-unpublished-require": "off",
			"n/no-unpublished-import": "off",
			"jsdoc/require-jsdoc": "off",
		},
	},
	{
		files: ["benchmark/**/*"],
		languageOptions: {
			ecmaVersion: "latest",
		},
		rules: {
			"no-console": "off",
			"n/hashbang": "off",
			"n/no-unsupported-features/node-builtins": "off",
			"n/no-unsupported-features/es-syntax": "off",
			"n/no-process-exit": "off",
		},
	},
]);
