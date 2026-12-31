"use strict";

const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

/** @typedef {import("../lib/index").TimeInfoEntries} TimeInfoEntries */

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(10000);

/**
 * @param {InstanceType<typeof Watchpack>} w watchpack
 * @returns {{ fileTimeInfoEntries: TimeInfoEntries, contextTimeInfoEntries: TimeInfoEntries }} what collectTimeInfoEntries gives
 */
const collect = (w) => {
	/** @type {TimeInfoEntries} */
	const fileTimeInfoEntries = new Map();
	/** @type {TimeInfoEntries} */
	const contextTimeInfoEntries = new Map();
	w.collectTimeInfoEntries(fileTimeInfoEntries, contextTimeInfoEntries);
	return { fileTimeInfoEntries, contextTimeInfoEntries };
};

/**
 * @param {TimeInfoEntries} map map
 * @returns {[string, unknown][]} its entries, sorted
 */
const sorted = (map) =>
	[...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

describe("getLazyTimeInfoEntries", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should give what collectTimeInfoEntries gives", (done) => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		testHelper.file("c");
		testHelper.tick(400, () => {
			const w = new Watchpack();
			const missing = path.join(fixtures, "missing");
			w.watch({
				files: [path.join(fixtures, "c"), missing],
				directories: [path.join(fixtures, "dir")],
			});
			testHelper.tick(400, () => {
				const lazy = w.getLazyTimeInfoEntries();
				const eager = collect(w);
				const keys = [
					...eager.fileTimeInfoEntries.keys(),
					path.join(fixtures, "unknown"),
				];
				for (const key of keys) {
					expect([key, lazy.fileTimeInfoEntries.has(key)]).toEqual([
						key,
						eager.fileTimeInfoEntries.has(key),
					]);
					expect(lazy.fileTimeInfoEntries.get(key)).toBe(
						eager.fileTimeInfoEntries.get(key),
					);
				}
				expect(lazy.fileTimeInfoEntries.get(missing)).toBeNull();
				expect(sorted(lazy.fileTimeInfoEntries)).toEqual(
					sorted(eager.fileTimeInfoEntries),
				);
				expect(sorted(lazy.contextTimeInfoEntries)).toEqual(
					sorted(eager.contextTimeInfoEntries),
				);
				// each of these reads all entries of a fresh snapshot
				const dir = path.join(fixtures, "dir");
				expect(
					w.getLazyTimeInfoEntries().contextTimeInfoEntries.get(dir),
				).toEqual(eager.contextTimeInfoEntries.get(dir));
				expect(w.getLazyTimeInfoEntries().contextTimeInfoEntries.has(dir)).toBe(
					true,
				);
				const { size } = eager.fileTimeInfoEntries;
				expect([
					...w.getLazyTimeInfoEntries().fileTimeInfoEntries.keys(),
				]).toHaveLength(size);
				expect([
					...w.getLazyTimeInfoEntries().fileTimeInfoEntries.values(),
				]).toHaveLength(size);
				expect([
					...w.getLazyTimeInfoEntries().fileTimeInfoEntries.entries(),
				]).toHaveLength(size);
				let count = 0;
				// eslint-disable-next-line unicorn/no-for-each
				w.getLazyTimeInfoEntries().fileTimeInfoEntries.forEach(() => {
					count++;
				});
				expect(count).toBe(size);
				w.close();
				done();
			});
		});
	});

	it("should give the entry of a file given with forward slashes", (done) => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(400, () => {
			const w = new Watchpack();
			const file = path.join(fixtures, "dir", "a").replace(/\\/g, "/");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const lazy = w.getLazyTimeInfoEntries();
				const eager = collect(w);
				expect(lazy.fileTimeInfoEntries.get(file)).toBeDefined();
				expect(lazy.fileTimeInfoEntries.get(file)).toBe(
					eager.fileTimeInfoEntries.get(file),
				);
				w.close();
				done();
			});
		});
	});

	it("should keep the entries of its call until the next watch", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const w = new Watchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "a");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const before = collect(w).fileTimeInfoEntries.get(file);
				const lazy = w.getLazyTimeInfoEntries();
				w.once("aggregated", () => {
					try {
						const now = collect(w).fileTimeInfoEntries.get(file);
						expect(now).not.toBe(before);
						expect(lazy.fileTimeInfoEntries.get(file)).toBe(before);
						expect(lazy.fileTimeInfoEntries.size).toBe(
							collect(w).fileTimeInfoEntries.size,
						);
						w.close();
						done();
					} catch (err) {
						w.close();
						done(err);
					}
				});
				testHelper.file("a");
			});
		});
	});

	it("should give the same maps until a change or the next watch", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const w = new Watchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "a");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const first = w.getLazyTimeInfoEntries();
				expect(w.getLazyTimeInfoEntries().fileTimeInfoEntries).toBe(
					first.fileTimeInfoEntries,
				);
				w.once("aggregated", () => {
					try {
						// the change filled the first maps
						const second = w.getLazyTimeInfoEntries();
						expect(second.fileTimeInfoEntries).not.toBe(
							first.fileTimeInfoEntries,
						);
						w.watch([file], []);
						expect(w.getLazyTimeInfoEntries().fileTimeInfoEntries).not.toBe(
							second.fileTimeInfoEntries,
						);
						w.close();
						done();
					} catch (err) {
						w.close();
						done(err);
					}
				});
				testHelper.file("a");
			});
		});
	});

	it("should give the entries of a directory given in another spelling", (done) => {
		testHelper.dir("dir");
		testHelper.dir("other");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("other", "b"));
		testHelper.tick(400, () => {
			const w = new Watchpack();
			// files of a directory watcher are keyed by normalized paths
			const doubled = `${fixtures}${path.sep}${path.sep}dir`;
			const forward = path.join(fixtures, "other").replace(/\\/g, "/");
			w.watch({ directories: [doubled, forward] });
			testHelper.tick(400, () => {
				const lazy = w.getLazyTimeInfoEntries();
				const eager = collect(w);
				const keys = [...eager.fileTimeInfoEntries.keys()];
				expect(keys).toContain(path.join(fixtures, "dir", "a"));
				expect(keys).toContain(path.join(fixtures, "other", "b"));
				for (const key of keys) {
					expect([key, lazy.fileTimeInfoEntries.get(key)]).toEqual([
						key,
						eager.fileTimeInfoEntries.get(key),
					]);
				}
				w.close();
				done();
			});
		});
	});

	it("should keep what is set on it", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const w = new Watchpack();
			const file = path.join(fixtures, "a");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const lazy = w.getLazyTimeInfoEntries();
				const eager = collect(w);
				lazy.fileTimeInfoEntries.set("ignored", null);
				expect(lazy.fileTimeInfoEntries.get("ignored")).toBeNull();
				expect(lazy.fileTimeInfoEntries.get(file)).toBe(
					eager.fileTimeInfoEntries.get(file),
				);
				expect(lazy.fileTimeInfoEntries.delete(file)).toBe(true);
				expect(lazy.fileTimeInfoEntries.has(file)).toBe(false);
				lazy.contextTimeInfoEntries.clear();
				expect(lazy.contextTimeInfoEntries.size).toBe(0);
				w.close();
				done();
			});
		});
	});
});
