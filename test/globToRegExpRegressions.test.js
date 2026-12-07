"use strict";

const globToRegExp = require("../lib/util/globToRegExp");

/**
 * @param {string} glob glob
 * @returns {RegExp} the regexp watchpack builds for an `ignored` glob
 */
const ignoredRegExp = (glob) => new RegExp(`^${globToRegExp(glob)}(?:$|\\/)`);

describe("globToRegExp", () => {
	it("should match a globstar that ends a brace alternative (HLB9T429)", () => {
		const regexp = ignoredRegExp("{dist/**/,build}");
		expect(regexp.test("dist/a")).toBe(true);
		expect(regexp.test("dist/a/b")).toBe(true);
		expect(regexp.test("build")).toBe(true);
		expect(regexp.test("src/a")).toBe(false);

		const group = ignoredRegExp("**/{node_modules,}");
		expect(group.test("a/b")).toBe(true);
		expect(group.test("a/node_modules")).toBe(true);
	});

	it("should match line terminators with a trailing globstar (ADQJEKAR)", () => {
		const regexp = ignoredRegExp("a/**");
		expect(regexp.test("a/x\ny")).toBe(true);
		expect(regexp.test("a/x\r\ny/z")).toBe(true);
	});

	it("should read nested brace groups", () => {
		expect(globToRegExp("{a,{b,c},d}")).toBe("(a|(b|c)|d)");
		const regexp = ignoredRegExp("{a,{b,c},d}");
		expect(regexp.test("d")).toBe(true);
		expect(regexp.test("c,d")).toBe(false);
	});
});
