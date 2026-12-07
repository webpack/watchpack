"use strict";

const fs = require("fs");
const path = require("path");
const LinkResolver = require("../lib/LinkResolver");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-findings");
	fs.symlinkSync(__dirname, probe, "dir");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

describe("LinkResolver with symlinks", () => {
	if (symlinksSupported) {
		describe("LinkResolver", () => {
			beforeEach((done) => {
				testHelper.before(done);
			});

			afterEach((done) => {
				testHelper.after(done);
			});

			it("should stop at a symlink loop without duplicates (85XFAJ3Z, ONR41VZ3)", () => {
				fs.symlinkSync("loop-b", path.join(fixtures, "loop-a"));
				fs.symlinkSync("loop-a", path.join(fixtures, "loop-b"));
				const result = new LinkResolver().resolve(
					path.join(fixtures, "loop-a"),
				);
				expect(new Set(result).size).toBe(result.length);
				expect(result).toContain(path.join(fixtures, "loop-a"));
				expect(result).toContain(path.join(fixtures, "loop-b"));
			});

			it("should keep the loop entry for a path below a symlink loop", () => {
				fs.symlinkSync("loop-b", path.join(fixtures, "loop-a"));
				fs.symlinkSync("loop-a", path.join(fixtures, "loop-b"));
				const result = new LinkResolver().resolve(
					path.join(fixtures, "loop-a", "x"),
				);
				expect(result[0]).toBe(path.join(fixtures, "loop-a", "x"));
				expect(result).toContain(path.join(fixtures, "loop-a"));
				expect(result).toContain(path.join(fixtures, "loop-b"));
				// deeper, only the links of the loop, no path below them
				const deeper = new LinkResolver().resolve(
					path.join(fixtures, "loop-a", "x", "y"),
				);
				expect(deeper.slice(1).sort()).toEqual(
					[path.join(fixtures, "loop-a"), path.join(fixtures, "loop-b")].sort(),
				);
			});

			it("should not cache the incomplete results inside a symlink loop", () => {
				const names = ["cyc-a", "cyc-b", "cyc-c"];
				for (let i = 0; i < names.length; i++) {
					fs.symlinkSync(
						names[(i + 1) % names.length],
						path.join(fixtures, names[i]),
					);
				}
				const resolver = new LinkResolver();
				resolver.resolve(path.join(fixtures, "cyc-a"));
				const result = resolver.resolve(path.join(fixtures, "cyc-c"));
				for (const name of names) {
					expect(result).toContain(path.join(fixtures, name));
				}
			});

			// Windows resolves a `..` in a link by dropping the segment before it
			if (process.platform !== "win32") {
				it("should resolve `..` after a symlinked directory as the OS does (I8GSIITW)", () => {
					testHelper.dir("real");
					testHelper.dir(path.join("real", "deep"));
					testHelper.file(path.join("real", "f"));
					testHelper.dir("w");
					fs.symlinkSync(
						path.join("..", "real", "deep"),
						path.join(fixtures, "w", "sub"),
						"dir",
					);
					// not path.join, which would drop the `..` as text
					fs.symlinkSync(
						["sub", "..", "f"].join(path.sep),
						path.join(fixtures, "w", "link"),
						"file",
					);
					const result = new LinkResolver().resolve(
						path.join(fixtures, "w", "link"),
					);
					expect(result[0]).toBe(
						fs.realpathSync.native(path.join(fixtures, "w", "link")),
					);
					expect(result).toContain(path.join(fixtures, "w", "sub"));
					expect(result).toContain(path.join(fixtures, "w", "link"));
					expect(new Set(result).size).toBe(result.length);
				});
			}

			it("should treat a path below a file as no link (ZKQ9OFDP)", () => {
				testHelper.file("a-file");
				const target = path.join(fixtures, "a-file", "below");
				expect(new LinkResolver().resolve(target)).toEqual([target]);
			});
		});
	} else {
		it("symlinks (not supported in this environment)", () => {
			expect(symlinksSupported).toBe(false);
		});
	}
});
