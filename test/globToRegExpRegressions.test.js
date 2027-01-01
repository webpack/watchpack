"use strict";

const assert = require("assert");
const globToRegExp = require("../lib/util/globToRegExp");
const { describe, it } = require("./helpers/runner");

/**
 * @param {string} glob glob
 * @returns {RegExp} the regexp watchpack builds for an `ignored` glob
 */
const ignoredRegExp = (glob) => new RegExp(`^${globToRegExp(glob)}(?:$|\\/)`);

describe("globToRegExp", () => {
	it("should match a globstar that ends a brace alternative (HLB9T429)", () => {
		const regexp = ignoredRegExp("{dist/**/,build}");
		assert.strictEqual(regexp.test("dist/a"), true);
		assert.strictEqual(regexp.test("dist/a/b"), true);
		assert.strictEqual(regexp.test("build"), true);
		assert.strictEqual(regexp.test("src/a"), false);

		const group = ignoredRegExp("**/{node_modules,}");
		assert.strictEqual(group.test("a/b"), true);
		assert.strictEqual(group.test("a/node_modules"), true);
	});

	it("should match line terminators with a trailing globstar (ADQJEKAR)", () => {
		const regexp = ignoredRegExp("a/**");
		assert.strictEqual(regexp.test("a/x\ny"), true);
		assert.strictEqual(regexp.test("a/x\r\ny/z"), true);
	});

	it("should read nested brace groups", () => {
		assert.strictEqual(globToRegExp("{a,{b,c},d}"), "(a|(b|c)|d)");
		const regexp = ignoredRegExp("{a,{b,c},d}");
		assert.strictEqual(regexp.test("d"), true);
		assert.strictEqual(regexp.test("c,d"), false);
	});

	it("should not count braces inside a character class as a group", () => {
		const regexp = ignoredRegExp("/work/{a,[{]},c");
		assert.strictEqual(regexp.test("/work/a"), false);
		assert.strictEqual(regexp.test("/work/a,c"), true);
		assert.strictEqual(regexp.test("/work/{,c"), true);
	});

	it("should not start a character class at an escaped bracket", () => {
		const regexp = ignoredRegExp(String.raw`/work/\[{a,b}`);
		assert.strictEqual(regexp.test("/work/[a"), true);
		assert.strictEqual(regexp.test("/work/[b"), true);
		// an escaped closing bracket does not end the class
		const inClass = ignoredRegExp(String.raw`/w/[\]{]x`);
		assert.strictEqual(inClass.test("/w/]x"), true);
		assert.strictEqual(inClass.test("/w/{x"), true);
	});

	it("should match repeated globstars before a brace group in linear time", () => {
		const regexp = new RegExp(`^${globToRegExp("**/**/{x,y}")}$`);
		assert.strictEqual(globToRegExp("**/**/{x,y}"), globToRegExp("**/{x,y}"));
		assert.strictEqual(regexp.test(`${"a/".repeat(20000)}q`), false);
		assert.strictEqual(regexp.test("a/b/x"), true);
		assert.strictEqual(ignoredRegExp("**/**/{,}").test("a/b"), true);
	});
});
