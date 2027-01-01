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

describe("getTimeInfoEntries({ lazy: true })", () => {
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
			const watchOptions = {
				files: [path.join(fixtures, "c"), missing],
				directories: [path.join(fixtures, "dir")],
			};
			w.watch(watchOptions);
			/**
			 * @returns {import("../lib/index").LazyTimeInfoEntries} maps of a snapshot no read filled
			 */
			const fresh = () => {
				// a call after a read would give the filled maps again
				w.watch(watchOptions);
				return w.getTimeInfoEntries({ lazy: true });
			};
			testHelper.tick(400, () => {
				const lazy = w.getTimeInfoEntries({ lazy: true });
				const eager = collect(w);
				const keys = [
					...eager.fileTimeInfoEntries.keys(),
					path.join(fixtures, "unknown"),
					// no watcher is in its directory
					path.join(fixtures, "unknown", "file"),
					// its directory is itself
					path.parse(fixtures).root,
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
				expect(fresh().contextTimeInfoEntries.get(dir)).toEqual(
					eager.contextTimeInfoEntries.get(dir),
				);
				expect(fresh().contextTimeInfoEntries.has(dir)).toBe(true);
				const { size } = eager.fileTimeInfoEntries;
				expect([...fresh().fileTimeInfoEntries.keys()]).toHaveLength(size);
				expect([...fresh().fileTimeInfoEntries.values()]).toHaveLength(size);
				expect([...fresh().fileTimeInfoEntries.entries()]).toHaveLength(size);
				let count = 0;
				// eslint-disable-next-line unicorn/no-for-each
				fresh().fileTimeInfoEntries.forEach(() => {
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
		testHelper.dir(path.join("dir", "sub"));
		testHelper.tick(400, () => {
			const w = new Watchpack();
			/**
			 * @param {string} name a name in the fixtures
			 * @returns {string} its path with forward slashes
			 */
			const forward = (name) => path.join(fixtures, name).replace(/\\/g, "/");
			const file = forward(path.join("dir", "a"));
			// on Windows these differ from the normalized paths of their watchers
			const missing = forward(path.join("dir", "missing"));
			const directory = forward(path.join("dir", "sub"));
			w.watch([file, missing, directory], []);
			testHelper.tick(400, () => {
				const lazy = w.getTimeInfoEntries({ lazy: true });
				const eager = collect(w);
				expect(lazy.fileTimeInfoEntries.get(file)).toBeDefined();
				for (const key of [file, missing, directory]) {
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

	it("should keep the entries of its call until the next watch", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const w = new Watchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "a");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const before = collect(w).fileTimeInfoEntries.get(file);
				const lazy = w.getTimeInfoEntries({ lazy: true });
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
				const first = w.getTimeInfoEntries({ lazy: true });
				expect(w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries).toBe(
					first.fileTimeInfoEntries,
				);
				// reading all entries is no change
				expect(first.fileTimeInfoEntries.size).toBeGreaterThan(0);
				expect(first.contextTimeInfoEntries.has(fixtures)).toBe(true);
				expect(w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries).toBe(
					first.fileTimeInfoEntries,
				);
				w.once("aggregated", () => {
					try {
						// the change filled the first maps
						const second = w.getTimeInfoEntries({ lazy: true });
						expect(second.fileTimeInfoEntries).not.toBe(
							first.fileTimeInfoEntries,
						);
						w.watch([file], []);
						expect(
							w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries,
						).not.toBe(second.fileTimeInfoEntries);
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

	it("should miss a key that is not a path, as a Map does", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const w = new Watchpack({ aggregateTimeout: 50 });
			w.watch([path.join(fixtures, "a")], []);
			testHelper.tick(400, () => {
				const { fileTimeInfoEntries } = w.getTimeInfoEntries({ lazy: true });
				for (const key of [undefined, null, 1, {}]) {
					expect(
						fileTimeInfoEntries.get(
							/** @type {string} */ (/** @type {unknown} */ (key)),
						),
					).toBeUndefined();
					expect(
						fileTimeInfoEntries.has(
							/** @type {string} */ (/** @type {unknown} */ (key)),
						),
					).toBe(false);
				}
				w.close();
				done();
			});
		});
	});

	it("should keep the entries of two Watchpacks that read one directory", (done) => {
		testHelper.file("a");
		testHelper.tick(400, () => {
			const first = new Watchpack({ aggregateTimeout: 50 });
			const second = new Watchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "a");
			first.watch([file], []);
			second.watch([file], []);
			testHelper.tick(400, () => {
				const firstMap = first.getTimeInfoEntries({
					lazy: true,
				}).fileTimeInfoEntries;
				const secondMap = second.getTimeInfoEntries({
					lazy: true,
				}).fileTimeInfoEntries;
				const before = collect(first).fileTimeInfoEntries.get(file);
				first.once("aggregated", () => {
					try {
						expect(firstMap.get(file)).toEqual(before);
						expect(secondMap.get(file)).toEqual(before);
						expect(collect(first).fileTimeInfoEntries.get(file)).not.toEqual(
							before,
						);
						first.close();
						second.close();
						done();
					} catch (err) {
						first.close();
						second.close();
						done(err);
					}
				});
				testHelper.file("a");
			});
		});
	});

	it.each([false, 100])(
		"should release a snapshot of overlapping file and directory watches (poll: %s)",
		async (poll) => {
			testHelper.dir("dir");
			testHelper.dir(path.join("dir", "sub"));
			testHelper.file(path.join("dir", "sub", "a"));
			const w = new Watchpack({ poll });
			const options = {
				files: [path.join(fixtures, "dir", "sub", "a")],
				directories: [path.join(fixtures, "dir")],
			};
			try {
				w.watch(options);
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				w.getTimeInfoEntries({ lazy: true });
				expect(() => w.watch(options)).not.toThrow();
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				w.getTimeInfoEntries({ lazy: true });
				expect(() => w.close()).not.toThrow();
			} finally {
				w.close();
			}
		},
	);

	it.each([false, 100])(
		"should keep old entries on a change to overlapping watches (poll: %s)",
		async (poll) => {
			testHelper.dir("dir");
			testHelper.dir(path.join("dir", "sub"));
			const name = path.join("dir", "sub", "a");
			testHelper.file(name);
			testHelper.mtime(name, Date.now() - 5000);
			const file = path.join(fixtures, name);
			const w = new Watchpack({ poll, aggregateTimeout: 50 });
			try {
				w.watch({
					files: [file],
					directories: [path.join(fixtures, "dir")],
					startTime: Date.now(),
				});
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				const { fileTimeInfoEntries } = w.getTimeInfoEntries({ lazy: true });
				const before = collect(w).fileTimeInfoEntries.get(file);
				const changed = new Promise((resolve) => {
					w.on("aggregated", (changes) => {
						if (changes.has(file)) resolve(undefined);
					});
				});
				testHelper.file(name);
				await changed;
				expect(fileTimeInfoEntries.get(file)).toEqual(before);
				expect(
					w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries.get(file),
				).not.toEqual(before);
			} finally {
				w.close();
			}
		},
	);

	it.each([false, 100])(
		"should give current entries after adding disjoint watches (poll: %s)",
		async (poll) => {
			for (const dir of ["a", "b", "c"]) {
				testHelper.dir(dir);
				testHelper.file(path.join(dir, "file"));
			}
			const firstFile = path.join(fixtures, "a", "file");
			const addedFile = path.join(fixtures, "b", "file");
			const nestedFile = path.join(fixtures, "c", "file");
			const w = new Watchpack({ poll });
			const other = new Watchpack({ poll });
			try {
				// Keep both the original and the added directory watchers ready,
				// so an initial scan or accuracy change cannot invalidate the maps.
				other.watch([firstFile, addedFile, nestedFile], []);
				await new Promise((resolve) => {
					other.once("ready", () => resolve(undefined));
				});
				w.watch([firstFile], []);
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				const first = w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries;
				expect(first.has(firstFile)).toBe(true);
				expect(first.has(addedFile)).toBe(false);
				w.add({ files: [firstFile] });
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				expect(w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries).toBe(
					first,
				);
				w.add({ files: [addedFile] });
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				const second = w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries;
				expect(second).not.toBe(first);
				expect(first.has(addedFile)).toBe(false);
				expect(second.has(addedFile)).toBe(true);
				expect(second.get(addedFile)).toEqual(
					collect(w).fileTimeInfoEntries.get(addedFile),
				);
				w.add({ directories: [path.dirname(nestedFile)] });
				await new Promise((resolve) => {
					w.once("ready", () => resolve(undefined));
				});
				const third = w.getTimeInfoEntries({ lazy: true });
				expect(third.fileTimeInfoEntries).not.toBe(second);
				expect(second.has(nestedFile)).toBe(false);
				expect(third.fileTimeInfoEntries.has(nestedFile)).toBe(true);
				const eager = collect(w);
				expect(sorted(third.fileTimeInfoEntries)).toEqual(
					sorted(eager.fileTimeInfoEntries),
				);
				expect(sorted(third.contextTimeInfoEntries)).toEqual(
					sorted(eager.contextTimeInfoEntries),
				);
			} finally {
				w.close();
				other.close();
			}
		},
	);

	it("should give the same maps after a change another Watchpack reads", (done) => {
		testHelper.dir("dir");
		testHelper.dir("other");
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(400, () => {
			const w = new Watchpack({ aggregateTimeout: 50 });
			const other = new Watchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "dir", "a");
			w.watch([file], []);
			testHelper.tick(400, () => {
				const first = w.getTimeInfoEntries({ lazy: true });
				other.watch({ directories: [path.join(fixtures, "other")] });
				other.once("aggregated", () => {
					try {
						expect(
							w.getTimeInfoEntries({ lazy: true }).fileTimeInfoEntries,
						).toBe(first.fileTimeInfoEntries);
						expect(first.fileTimeInfoEntries.get(file)).toBe(
							collect(w).fileTimeInfoEntries.get(file),
						);
						w.close();
						other.close();
						done();
					} catch (err) {
						w.close();
						other.close();
						done(err);
					}
				});
				testHelper.tick(400, () => {
					testHelper.file(path.join("other", "b"));
				});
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
				const lazy = w.getTimeInfoEntries({ lazy: true });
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

	it("should keep the entries of its call when the fs accuracy drops", (done) => {
		// a fresh module starts at the default 2000ms accuracy
		/** @type {typeof Watchpack} */
		let FreshWatchpack = Watchpack;
		jest.isolateModules(() => {
			FreshWatchpack = require("../lib");
		});
		const whole = Math.floor(Date.now() / 2000) * 2000 - 4000;
		testHelper.file("a");
		testHelper.mtime("a", whole);
		testHelper.mtime(".", whole);
		testHelper.tick(400, () => {
			const w = new FreshWatchpack({ aggregateTimeout: 50 });
			const file = path.join(fixtures, "a");
			const other = path.join(fixtures, "b");
			// on a case-insensitive file system the same file as a
			const alias = path.join(fixtures, "A");
			w.watch([file, other, alias], []);
			testHelper.tick(400, () => {
				const { fileTimeInfoEntries } = w.getTimeInfoEntries({ lazy: true });
				const before = {
					.../** @type {import("../lib/index").Entry} */ (
						fileTimeInfoEntries.get(file)
					),
				};
				/**
				 * @param {Set<string>} changes changed files
				 */
				const onAggregated = (changes) => {
					// macOS may report the earlier writes of a late
					if (!changes.has(other)) return;
					w.removeListener("aggregated", onAggregated);
					try {
						// read before a collect corrects the entry of a
						const aliasEntry = w
							.getTimeInfoEntries({ lazy: true })
							.fileTimeInfoEntries.get(alias);
						expect(aliasEntry).toEqual(
							collect(w).fileTimeInfoEntries.get(alias),
						);
						const collected = collect(w).fileTimeInfoEntries.get(file);
						// WHY: whole milliseconds lower the accuracy to 10 at most,
						// and macOS may already be there before b changes
						if (before.accuracy > 10) {
							// the mtime of b lowers the accuracy that a is collected with
							expect(collected).not.toEqual(before);
						} else {
							expect(collected).toEqual(before);
						}
						expect(fileTimeInfoEntries.get(file)).toEqual(before);
						w.close();
						done();
					} catch (err) {
						w.close();
						done(err);
					}
				};
				w.on("aggregated", onAggregated);
				testHelper.file("b");
				testHelper.mtime("b", whole + 1237);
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
				const lazy = w.getTimeInfoEntries({ lazy: true });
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
