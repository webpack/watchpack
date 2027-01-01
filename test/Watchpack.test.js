"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WatchpackTest = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	isolateModules,
	it,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

/** @typedef {import("../lib/index").Entry} Entry */
/** @typedef {import("../lib/index").Changes} Changes */

setDefaultTimeout(10000);

describe("Watchpack", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should watch a single file", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
		});
	});

	it("should aggregate changes while paused", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		testHelper.file("a");
		testHelper.file("b");
		w.watch([path.join(fixtures, "a"), path.join(fixtures, "b")], []);
		testHelper.tick(() => {
			w.pause();
			w.on("change", (_file) => {
				throw new Error("should not be emitted");
			});
			w.on("aggregated", (_changes) => {
				throw new Error("should not be emitted");
			});
			testHelper.tick(() => {
				testHelper.file("a");
				testHelper.remove("b");
				testHelper.file("b");
				testHelper.remove("a");
				testHelper.tick(() => {
					const { changes, removals } = w.getAggregated();
					assert.deepStrictEqual([...changes], [path.join(fixtures, "b")]);
					assert.deepStrictEqual([...removals], [path.join(fixtures, "a")]);
					w.close();
					done();
				});
			});
		});
	});

	it("should not watch a single ignored file (glob)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: "**/a",
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				assert.strictEqual(changeEvents, 0);
				assert.strictEqual(aggregatedEvents, 0);
				assert.strictEqual(testHelper.getNumberOfWatchers(), 0);
				w.close();
				done();
			});
		});
	});

	it("should not watch a single ignored file (regexp)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: /\/a$/,
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				assert.strictEqual(changeEvents, 0);
				assert.strictEqual(aggregatedEvents, 0);
				assert.strictEqual(testHelper.getNumberOfWatchers(), 0);
				w.close();
				done();
			});
		});
	});

	it("should not watch a single ignored file (function)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: (entry) => entry.includes("a"),
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				assert.strictEqual(changeEvents, 0);
				assert.strictEqual(aggregatedEvents, 0);
				assert.strictEqual(testHelper.getNumberOfWatchers(), 0);
				w.close();
				done();
			});
		});
	});

	it("should watch multiple files", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes].sort(), [
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
			]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
				path.join(fixtures, "a"),
			]);
			assert.deepStrictEqual(Object.keys(w.getTimes()).sort(), [
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
			]);
			w.close();
			done();
		});
		w.watch([path.join(fixtures, "a"), path.join(fixtures, "b")], []);
		testHelper.tick(400, () => {
			testHelper.file("a");
			testHelper.tick(400, () => {
				testHelper.file("b");
				testHelper.tick(400, () => {
					testHelper.file("a");
					testHelper.tick(400, () => {
						testHelper.file("b");
						testHelper.tick(400, () => {
							testHelper.file("a");
						});
					});
				});
			});
		});
	});

	it("should watch a directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "a")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "a"));
			});
		});
	});

	it("should not watch an ignored directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: ["**/dir"],
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "a"));
				testHelper.tick(1000, () => {
					assert.strictEqual(changeEvents, 0);
					assert.strictEqual(aggregatedEvents, 0);
					assert.strictEqual(testHelper.getNumberOfWatchers(), 0);
					w.close();
					done();
				});
			});
		});
	});

	it("should not watch an ignored file in a directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: ["**/a"],
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "a"));
				testHelper.tick(1000, () => {
					assert.strictEqual(changeEvents, 0);
					assert.strictEqual(aggregatedEvents, 0);
					w.close();
					done();
				});
			});
		});
	});

	it("should not watch ignored files in a directory (mixed glob and regexp)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: ["**/.cache", /generated$/],
		});
		let changeEvents = 0;
		let aggregatedEvents = 0;
		w.on("change", () => {
			changeEvents++;
		});
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", ".cache"));
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", ".cache", "a"));
				testHelper.file(path.join("dir", "generated"));
				testHelper.tick(1000, () => {
					assert.strictEqual(changeEvents, 0);
					assert.strictEqual(aggregatedEvents, 0);
					w.close();
					done();
				});
			});
		});
	});

	it("should still watch non-ignored files in a directory (mixed glob and regexp)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: ["**/.cache", /generated$/],
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "dir", "watched"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "watched"));
			});
		});
	});

	it("should not watch ignored files in a directory (mixed glob, regexp and function)", (done) => {
		/** @type {string[]} */
		const tested = [];
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: [
				"**/.cache",
				/generated$/,
				(item) => {
					tested.push(item);
					return path.basename(item) === "skipped";
				},
			],
		});
		/** @type {string[]} */
		const changed = [];
		w.on("change", (file) => {
			changed.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual(changed, [path.join(fixtures, "dir", "watched")]);
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			// a function gets the path as it is, separators too
			assert.ok(tested.includes(path.join(fixtures, "dir", "skipped")));
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", ".cache"));
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", ".cache", "a"));
				testHelper.file(path.join("dir", "generated"));
				testHelper.file(path.join("dir", "skipped"));
				testHelper.tick(200, () => {
					testHelper.file(path.join("dir", "watched"));
				});
			});
		});
	});

	it("should not watch files any function of an ignored array ignores", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
			ignored: [
				(item) => path.basename(item) === "a",
				(item) => path.basename(item) === "b",
			],
		});
		/** @type {string[]} */
		const changed = [];
		w.on("change", (file) => {
			changed.push(file);
		});
		w.on("aggregated", () => {
			assert.deepStrictEqual(changed, [path.join(fixtures, "dir", "c")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "a"));
				testHelper.file(path.join("dir", "b"));
				testHelper.tick(200, () => {
					testHelper.file(path.join("dir", "c"));
				});
			});
		});
	});

	it("should not watch a file the only function of an ignored array ignores", (done) => {
		const ignore = (/** @type {string} */ item) => path.basename(item) === "a";
		const w = new WatchpackTest({ aggregateTimeout: 300, ignored: [ignore] });
		assert.strictEqual(w.watcherOptions.ignored, ignore);
		/** @type {string[]} */
		const changed = [];
		w.on("change", (file) => {
			changed.push(file);
		});
		w.on("aggregated", () => {
			assert.deepStrictEqual(changed, [path.join(fixtures, "dir", "b")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(200, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(200, () => {
				testHelper.file(path.join("dir", "a"));
				testHelper.tick(200, () => {
					testHelper.file(path.join("dir", "b"));
				});
			});
		});
	});

	it.each([false, true])(
		"should ignore consistently with stateful regexps (array: %s)",
		(array) => {
			for (const regexp of [
				/node_modules/g,
				/\/node_modules/y,
				/\/node_modules/gy,
			]) {
				regexp.lastIndex = 2;
				const w = new WatchpackTest({ ignored: array ? [regexp] : regexp });
				try {
					for (let i = 0; i < 4; i++) {
						assert.strictEqual(
							w.watcherOptions.ignored("/node_modules/a"),
							true,
						);
						assert.strictEqual(
							w.watcherOptions.ignored("/node_modules/b"),
							true,
						);
						assert.strictEqual(
							w.watcherOptions.ignored("/a/node_modules/b"),
							!regexp.sticky,
						);
						assert.strictEqual(w.watcherOptions.ignored("/a/src/b"), false);
						assert.strictEqual(regexp.lastIndex, 2);
					}
				} finally {
					w.close();
				}
			}
		},
	);

	it("should watch a file when ignore is empty array", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
			ignored: [],
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
		});
	});

	it("should watch a file when ignore is an array with empty string", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
			ignored: ["", ""],
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
		});
	});

	it("should watch a file when ignore is empty string", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
			ignored: "",
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		w.watch([path.join(fixtures, "a")], []);
		testHelper.tick(() => {
			testHelper.file("a");
		});
	});

	it("should watch a file then a directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual([...removals], []);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "a")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "subdir"));
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(400, () => {
			w.watch([path.join(fixtures, "dir", "a")], []);
			testHelper.tick(() => {
				w.watch([], [path.join(fixtures, "dir")]);
				testHelper.tick(() => {
					testHelper.file(path.join("dir", "a"));
				});
			});
		});
	});

	it("should watch a directory (delete file)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "a")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.remove(path.join("dir", "a"));
			});
		});
	});

	it("should watch a directory (delete and recreate file)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "dir", "a"),
				path.join(fixtures, "dir", "b"),
				path.join(fixtures, "dir", "a"),
			]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			// Windows' ReadDirectoryChangesW can reorder rapid events, so give
			// each operation enough separation that the watcher observes them
			// in source order and we exit the initial scan before the first
			// change.
			testHelper.tick(500, () => {
				testHelper.remove(path.join("dir", "a"));
				testHelper.tick(500, () => {
					testHelper.file(path.join("dir", "b"));
					testHelper.tick(500, () => {
						testHelper.file(path.join("dir", "a"));
					});
				});
			});
		});
	});

	it("should watch a missing directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir", "sub")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "sub")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(() => {
			w.watch({ missing: [path.join(fixtures, "dir", "sub")] });
			testHelper.tick(() => {
				testHelper.dir(path.join("dir", "sub"));
			});
		});
	});

	it("should watch a directory (add directory)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "sub")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.dir(path.join("dir", "sub"));
			});
		});
	});

	it("should watch a directory (delete directory)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "sub", "a"));
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.remove(path.join("dir", "sub"));
			});
		});
	});

	it("should watch a directory (delete, restore and change directory)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual(
				[...changes],
				[path.join(fixtures, "dir", "sub", "a")],
			);
			assert.deepStrictEqual([...removals], []);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "sub", "a"));
		testHelper.tick(() => {
			w.watch([path.join(fixtures, "dir", "sub", "a")], []);
			testHelper.tick(() => {
				testHelper.remove(path.join("dir", "sub"));
				testHelper.tick(() => {
					testHelper.dir(path.join("dir", "sub"));
					testHelper.file(path.join("dir", "sub", "a"));
				});
			});
		});
	});

	it("should watch a directory (delete directory2)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "sub")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.remove(path.join("dir", "sub"));
			});
		});
	});

	it("should watch already watched directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [path.join(fixtures, "dir", "a")]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.tick(400, () => {
			w.watch([path.join(fixtures, "dir", "a")], []);
			testHelper.tick(1000, () => {
				w.watch([], [path.join(fixtures, "dir")]);
				testHelper.tick(400, () => {
					testHelper.remove(path.join("dir", "a"));
				});
			});
		});
	});

	it("should watch file in a sub directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "dir", "sub", "a"),
			]);
			const times = w.getTimeInfoEntries();
			const dir = /** @type {Entry} */ (times.get(path.join(fixtures, "dir")));
			const sub =
				/** @type {Entry} */
				(times.get(path.join(fixtures, "dir", "sub")));
			const a =
				/** @type {Entry} */
				(times.get(path.join(fixtures, "dir", "sub", "a")));
			assert.strictEqual(typeof dir, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(dir, "safeTime"),
				true,
			);
			assert.ok(sub.safeTime >= a.safeTime);
			assert.ok(dir.safeTime >= sub.safeTime);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.tick(() => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "a"));
			});
		});
	});

	it("should watch file in a sub directory (passed in maps)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "dir", "sub", "a"),
			]);
			const files = new Map();
			const directories = new Map();
			w.collectTimeInfoEntries(files, directories);
			const dir = directories.get(path.join(fixtures, "dir"));
			const dirAsFile = files.get(path.join(fixtures, "dir"));
			const sub = directories.get(path.join(fixtures, "dir", "sub"));
			const subAsFile = files.get(path.join(fixtures, "dir", "sub"));
			const a = files.get(path.join(fixtures, "dir", "sub", "a"));
			const file = files.get(path.join(fixtures, "file"));
			assert.strictEqual(typeof dir, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(dir, "safeTime"),
				true,
			);
			assert.strictEqual(typeof dirAsFile, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(dirAsFile, "safeTime"),
				false,
			);
			assert.strictEqual(typeof sub, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(sub, "safeTime"),
				true,
			);
			assert.strictEqual(typeof subAsFile, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(subAsFile, "safeTime"),
				false,
			);
			assert.strictEqual(typeof a, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(a, "safeTime"),
				true,
			);
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(a, "timestamp"),
				true,
			);
			assert.strictEqual(file, null);
			assert.ok(sub.safeTime >= a.safeTime);
			assert.ok(dir.safeTime >= sub.safeTime);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub2"));
		testHelper.tick(() => {
			w.watch([path.join(fixtures, "file")], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "a"));
			});
		});
	});

	it("should watch directory as file and directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", (_changes) => {
			const files = new Map();
			const directories = new Map();
			w.collectTimeInfoEntries(files, directories);
			// fixtures should exist
			const fixturesAsFile = files.get(path.join(fixtures));
			assert.strictEqual(typeof fixturesAsFile, "object");
			// dir should exist
			const dirAsFile = files.get(path.join(fixtures, "dir"));
			assert.strictEqual(typeof dirAsFile, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(dirAsFile, "safeTime"),
				false,
			);
			// a should have timestamp
			const a = files.get(path.join(fixtures, "dir", "sub", "a"));
			assert.strictEqual(typeof a, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(a, "safeTime"),
				true,
			);
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(a, "timestamp"),
				true,
			);
			// sub should have timestamp
			const sub = directories.get(path.join(fixtures, "dir", "sub"));
			assert.strictEqual(typeof sub, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(sub, "safeTime"),
				true,
			);
			// sub should exist as file
			const subAsFile = files.get(path.join(fixtures, "dir", "sub"));
			assert.strictEqual(typeof subAsFile, "object");
			assert.strictEqual(
				Object.prototype.hasOwnProperty.call(subAsFile, "safeTime"),
				false,
			);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub2"));
		testHelper.tick(() => {
			w.watch(
				[
					path.join(fixtures, "dir", "sub", "a"),
					path.join(fixtures, "dir", "sub"),
					path.join(fixtures),
				],
				[path.join(fixtures, "dir", "sub")],
			);
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "a"));
			});
		});
	});

	it("should watch 2 files in a not-existing directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes].sort(), [
				path.join(fixtures, "dir", "sub", "a"),
				path.join(fixtures, "dir", "sub", "b"),
			]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		w.watch(
			[
				path.join(fixtures, "dir", "sub", "a"),
				path.join(fixtures, "dir", "sub", "b"),
			],
			[],
		);
		testHelper.tick(() => {
			testHelper.dir(path.join("dir", "sub"));
			testHelper.file(path.join("dir", "sub", "a"));
			testHelper.file(path.join("dir", "sub", "b"));
		});
	});

	it("should watch file in a sub sub directory", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "dir", "sub", "sub", "a"),
			]);
			assert.deepStrictEqual(Object.keys(w.getTimes()).sort(), [
				path.join(fixtures, "dir"),
				path.join(fixtures, "dir", "sub"),
				path.join(fixtures, "dir", "sub", "sub"),
				path.join(fixtures, "dir", "sub", "sub", "a"),
			]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "sub"));
		testHelper.tick(2000, () => {
			w.watch([], [path.join(fixtures, "dir")], Date.now());
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "sub", "a"));
			});
		});
	});

	it("should watch file in a directory that contains special glob characters", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		/** @type {string[]} */
		const changeEvents = [];
		w.on("change", (file) => {
			if (changeEvents[changeEvents.length - 1] === file) return;
			changeEvents.push(file);
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
			assert.deepStrictEqual(changeEvents, [
				path.join(fixtures, "dir", "sub()", "a"),
			]);
			const times = w.getTimeInfoEntries();
			const dir = /** @type {Entry} */ (times.get(path.join(fixtures, "dir")));
			const sub =
				/** @type {Entry} */
				(times.get(path.join(fixtures, "dir", "sub()")));
			const a =
				/** @type {Entry} */
				(times.get(path.join(fixtures, "dir", "sub()", "a")));
			assert.ok(sub.safeTime >= a.safeTime);
			assert.ok(dir.safeTime >= sub.safeTime);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub()"));
		testHelper.tick(2000, () => {
			w.watch([], [path.join(fixtures, "dir")]);
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub()", "a"));
			});
		});
	});

	it("should detect a single change to future timestamps", (done) => {
		const options = {
			aggregateTimeout: 1000,
		};
		const w = new WatchpackTest(options);
		const w2 = new WatchpackTest(options);
		w.on("change", () => {
			throw new Error("should not report change event");
		});
		w.on("aggregated", () => {
			throw new Error("should not report aggregated event");
		});
		testHelper.file("a");
		testHelper.tick(400, () => {
			w2.watch([path.join(fixtures, "a")], [], Date.now());
			testHelper.tick(1000, () => {
				// wait for initial scan
				testHelper.mtime("a", Date.now() + 1000000);
				testHelper.tick(400, () => {
					w.watch([path.join(fixtures, "a")], [], Date.now());
					testHelper.tick(1000, () => {
						assert.strictEqual(true, true);
						w2.close();
						w.close();
						done();
					});
				});
			});
		});
	});

	it("should create different watchers for different options", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		const w2 = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		testHelper.file("a");
		testHelper.tick(400, () => {
			w.watch([path.join(fixtures, "a")], [], Date.now());
			w2.watch([path.join(fixtures, "a")], [], Date.now());
			testHelper.tick(1000, () => {
				testHelper.file("a");
				testHelper.tick(400, () => {
					testHelper.file("a");
					testHelper.tick(1000, () => {
						assert.strictEqual(true, true);
						w2.close();
						w.close();
						done();
					});
				});
			});
		});
	});

	it("should detect a past change to a file (timestamp)", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.ok(changeEvents > 0);
			w.close();
			done();
		});
		const startTime = Date.now();
		testHelper.tick(() => {
			testHelper.file("a");
			testHelper.tick(() => {
				w.watch([path.join(fixtures, "a")], [], startTime);
			});
		});
	});

	it("should not detect a past change to a file (watched)", (done) => {
		const w2 = new WatchpackTest();
		const w = new WatchpackTest();
		w.on("change", () => {
			throw new Error("Should not be detected");
		});
		testHelper.tick(() => {
			testHelper.file("b");
			w2.watch([path.join(fixtures, "b")], []);
			testHelper.tick(1000, () => {
				// wait for stable state
				testHelper.file("a");
				testHelper.tick(1000, () => {
					const startTime = Date.now();
					testHelper.tick(400, () => {
						w.watch([path.join(fixtures, "a")], [], startTime);
						testHelper.tick(1000, () => {
							assert.strictEqual(true, true);
							w.close();
							w2.close();
							done();
						});
					});
				});
			});
		});
	});

	it("should detect a past change to a file (watched)", (done) => {
		const w2 = new WatchpackTest();
		const w = new WatchpackTest();
		let changeEvents = 0;
		w.on("change", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			changeEvents++;
		});
		w.on("aggregated", (changes) => {
			assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
			assert.strictEqual(changeEvents, 1);
			w.close();
			w2.close();
			done();
		});
		testHelper.tick(() => {
			testHelper.file("b");
			w2.watch([path.join(fixtures, "b")], []);
			testHelper.tick(() => {
				const startTime = Date.now();
				testHelper.tick(() => {
					testHelper.file("a");
					testHelper.tick(400, () => {
						w.watch([path.join(fixtures, "a")], [], startTime);
					});
				});
			});
		});
	});

	it("should detect a past removal of a file (watched)", (done) => {
		testHelper.file("a");
		// one options object shares one watcher pool, as webpack does
		const options = {};
		const w2 = new WatchpackTest(options);
		const w = new WatchpackTest(options);
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes], []);
			assert.deepStrictEqual([...removals], [path.join(fixtures, "a")]);
			w.close();
			w2.close();
			done();
		});
		testHelper.tick(400, () => {
			w2.watch([path.join(fixtures, "a")], []);
			testHelper.tick(() => {
				const startTime = Date.now();
				testHelper.tick(() => {
					// attach once the shared pool has seen the removal, not a live one
					w2.once("remove", () => {
						testHelper.tick(() => {
							w.watch([path.join(fixtures, "a")], [], startTime);
						});
					});
					testHelper.remove("a");
				});
			});
		});
	});

	it("should not detect a removal before the start time when a later poll finished at the start time", (done) => {
		testHelper.file("a");
		// one options object shares one watcher pool, as webpack does
		const options = { poll: 50 };
		const w2 = new WatchpackTest(options);
		const w = new WatchpackTest(options);
		/** @type {string[]} */
		const events = [];
		w.on("remove", (file, type) => events.push(`remove ${type}`));
		w.on("aggregated", () => events.push("aggregated"));
		/** @type {import("./helpers/runner").Mock | undefined} */
		let now;
		testHelper.tick(400, () => {
			w2.watch([path.join(fixtures, "a")], []);
			w2.once("remove", () => {
				// every poll from now on finishes at the start time of `w`
				const startTime = Date.now() + 100;
				now = spyOn(Date, "now").mockReturnValue(startTime);
				testHelper.tick(200, () => {
					w.watch([path.join(fixtures, "a")], [], startTime);
					testHelper.tick(300, () => {
						/** @type {import("./helpers/runner").Mock} */ (now).mockRestore();
						w.close();
						w2.close();
						try {
							assert.deepStrictEqual(events, []);
							done();
						} catch (err) {
							done(err);
						}
					});
				});
			});
			testHelper.tick(200, () => testHelper.remove("a"));
		});
	});

	it("should detect the removal of a directory after the start time when attaching later", (done) => {
		testHelper.dir("dir");
		const options = { poll: 50 };
		const w2 = new WatchpackTest(options);
		const w = new WatchpackTest(options);
		/** @type {string[]} */
		const events = [];
		w.on("remove", (file, type) => events.push(`remove ${type}`));
		testHelper.tick(400, () => {
			w2.watch({ directories: [fixtures] });
			testHelper.tick(300, () => {
				const startTime = Date.now();
				testHelper.remove("dir");
				// two polls later, so the removal is not the newest scan
				testHelper.tick(300, () => {
					w.watch([path.join(fixtures, "dir")], [], startTime);
					testHelper.tick(300, () => {
						w.close();
						w2.close();
						try {
							assert.deepStrictEqual(events, [
								"remove watch (missing on attach)",
							]);
							done();
						} catch (err) {
							done(err);
						}
					});
				});
			});
		});
	});

	it("should detect a removal after the start time when its time was dropped", (done) => {
		// one more than the removal times a directory watcher keeps
		const count = 1001;
		testHelper.dir("dir");
		for (let i = 0; i < count; i++) {
			fs.writeFileSync(path.join(fixtures, "dir", `f${i}`), "");
		}
		const options = { poll: 50 };
		const w2 = new WatchpackTest(options);
		const w = new WatchpackTest(options);
		/** @type {Set<string>} */
		const removed = new Set();
		w.on("remove", (file, type) => {
			if (type === "watch (missing on attach)") removed.add(file);
		});
		const files = Array.from({ length: count }, (_, i) =>
			path.join(fixtures, "dir", `f${i}`),
		);
		testHelper.tick(400, () => {
			w2.watch({ directories: [path.join(fixtures, "dir")] });
			testHelper.tick(300, () => {
				const startTime = Date.now();
				for (const file of files) fs.unlinkSync(file);
				testHelper.tick(400, () => {
					// the scan drops one time, in the order it found the files:
					// whichever it is, every removal must still be reported
					w.watch(files, [], startTime);
					testHelper.tick(300, () => {
						w.close();
						w2.close();
						try {
							assert.strictEqual(removed.size, count);
							done();
						} catch (err) {
							done(err);
						}
					});
				});
			});
		});
	});

	it("should not detect a removal before the start time (watched)", (done) => {
		testHelper.file("a");
		// one options object shares one watcher pool, as webpack does
		const options = {};
		const w2 = new WatchpackTest(options);
		const w = new WatchpackTest(options);
		let aggregatedEvents = 0;
		w.on("aggregated", () => {
			aggregatedEvents++;
		});
		testHelper.tick(400, () => {
			w2.watch([path.join(fixtures, "a")], []);
			testHelper.tick(() => {
				w2.once("remove", () => {
					testHelper.tick(() => {
						w.watch([path.join(fixtures, "a")], [], Date.now());
						testHelper.tick(1000, () => {
							assert.strictEqual(aggregatedEvents, 0);
							w.close();
							w2.close();
							done();
						});
					});
				});
				testHelper.remove("a");
			});
		});
	});

	it("should watch a single file removal", (done) => {
		testHelper.file("a");
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		let removeEvents = 0;
		w.on("remove", (file) => {
			assert.strictEqual(file, path.join(fixtures, "a"));
			removeEvents++;
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...removals], [path.join(fixtures, "a")]);
			assert.strictEqual(removeEvents, 1);
			w.close();
			done();
		});
		testHelper.tick(400, () => {
			w.watch([path.join(fixtures, "a")], []);
			testHelper.tick(() => {
				testHelper.remove("a");
			});
		});
	});

	it("should watch multiple file removals", (done) => {
		let step = 0;
		testHelper.file("a");
		testHelper.file("b");
		const w = new WatchpackTest({
			aggregateTimeout: 3000,
		});
		/** @type {string[]} */
		const removeEvents = [];
		w.on("remove", (file) => {
			if (removeEvents[removeEvents.length - 1] === file) return;
			removeEvents.push(file);
		});
		w.on("aggregated", (changes, removals) => {
			assert.strictEqual(step, 6);
			assert.deepStrictEqual([...removals].sort(), [
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
			]);
			// @ts-expect-error for testing
			if (!+process.env.WATCHPACK_POLLING) {
				assert.deepStrictEqual(removeEvents, [
					path.join(fixtures, "a"),
					path.join(fixtures, "b"),
					path.join(fixtures, "a"),
					path.join(fixtures, "b"),
				]);
			}
			assert.deepStrictEqual(Object.keys(w.getTimes()).sort(), [
				path.join(fixtures, "a"),
				path.join(fixtures, "b"),
			]);
			w.close();
			done();
		});
		testHelper.tick(400, () => {
			w.watch([path.join(fixtures, "a"), path.join(fixtures, "b")], []);
			step = 1;
			testHelper.tick(1000, () => {
				testHelper.remove("a");
				step = 2;
				testHelper.tick(() => {
					testHelper.remove("b");
					step = 3;
					testHelper.tick(1000, () => {
						testHelper.file("a");
						testHelper.file("b");
						step = 4;
						testHelper.tick(1000, () => {
							testHelper.remove("a");
							step = 5;
							testHelper.tick(() => {
								testHelper.remove("b");
								step = 6;
							});
						});
					});
				});
			});
		});
	});

	it("should not report changes in initial scan when no start time is provided", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 100,
		});
		w.on("aggregated", () => {
			done(new Error("should not fire"));
		});
		testHelper.dir("dir");
		testHelper.dir("dir/b");
		testHelper.dir("dir/b/sub");
		testHelper.file("dir/b/sub/file");
		testHelper.dir("dir/b/sub/sub");
		testHelper.file("dir/b/sub/sub/file");
		testHelper.file("dir/b/file");
		testHelper.file("dir/a");
		testHelper.tick(1000, () => {
			w.watch({
				directories: [path.join(fixtures, "dir", "b", "sub")],
			});
			testHelper.tick(2000, () => {
				// no event fired
				w.watch({
					files: [path.join(fixtures, "dir", "a")],
					directories: [
						path.join(fixtures, "dir", "b", "sub"),
						path.join(fixtures, "dir", "b"),
					],
					missing: [path.join(fixtures, "dir", "c")],
				});
				testHelper.tick(2000, () => {
					assert.strictEqual(true, true);
					// no event fired
					w.close();
					done();
				});
			});
		});
	});

	it("should not report changes in initial scan when start time is provided", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 100,
		});
		w.on("aggregated", () => {
			done(new Error("should not fire"));
		});
		testHelper.dir("dir");
		testHelper.dir("dir/b");
		testHelper.dir("dir/b/sub");
		testHelper.file("dir/b/sub/file");
		testHelper.dir("dir/b/sub/sub");
		testHelper.file("dir/b/sub/sub/file");
		testHelper.file("dir/b/file");
		testHelper.file("dir/a");
		testHelper.tick(1000, () => {
			w.watch({
				directories: [path.join(fixtures, "dir", "b", "sub")],
				startTime: Date.now(),
			});
			testHelper.tick(2000, () => {
				// no event fired
				w.watch({
					files: [path.join(fixtures, "dir", "a")],
					directories: [
						path.join(fixtures, "dir", "b", "sub"),
						path.join(fixtures, "dir", "b"),
					],
					missing: [path.join(fixtures, "dir", "c")],
					startTime: Date.now(),
				});
				testHelper.tick(2000, () => {
					assert.strictEqual(true, true);
					// no event fired
					w.close();
					done();
				});
			});
		});
	});

	it("should not report directories created before start time when only directories are scanned (#295)", (done) => {
		// A fresh module starts at the default 2000ms FS_ACCURACY, which only the
		// stats seen during the scan can lower
		/** @type {typeof WatchpackTest} */
		let FreshWatchpack;
		isolateModules(() => {
			FreshWatchpack = require("../lib");
		});
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.tick(1100, () => {
			const w = new FreshWatchpack({
				aggregateTimeout: 100,
			});
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => {
				changes.push(file);
			});
			w.watch({
				directories: [path.join(fixtures, "dir")],
				startTime: Date.now(),
			});
			testHelper.tick(1000, () => {
				w.close();
				assert.deepStrictEqual(changes, []);
				done();
			});
		});
	});

	it("should learn the fs accuracy from the sub-millisecond part of mtime (#295)", (done) => {
		// as seen on Windows: mtime is a Date, which drops what is below a
		// millisecond, so a whole second there hides that the mtime is finer
		const second = Math.floor(Date.now() / 1000) * 1000 - 2000;
		// replaced by a fresh copy, whose fs accuracy starts at 2000ms
		let FreshWatchpack = WatchpackTest;
		/** @type {import("./helpers/runner").Mock[]} */
		const spies = [];
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		const sub = path.join(fixtures, "dir", "sub");
		/** @type {string[]} */
		const calls = [];
		/**
		 * @param {string} target target
		 * @param {import("fs").Stats} stats stats
		 * @returns {import("fs").Stats} the stats as seen on Windows for `sub`
		 */
		const asOnWindows = (target, stats) => {
			calls.push(target);
			if (target === sub) {
				stats.mtime = new Date(second);
				stats.mtimeMs = second + 0.3535;
				stats.birthtime = new Date(second);
				stats.birthtimeMs = second + 0.3535;
			}
			return stats;
		};
		isolateModules(() => {
			const freshFs = require("graceful-fs");

			const { lstat, lstatSync } = freshFs;
			spies.push(
				spyOn(freshFs, "lstatSync").mockImplementation(
					/** @type {typeof freshFs.lstatSync} */ (
						/** @type {unknown} */ (
							/**
							 * @param {string} target target
							 * @returns {import("fs").Stats} stats
							 */
							(target) => asOnWindows(target, lstatSync(target))
						)
					),
				),
				spyOn(freshFs, "lstat").mockImplementation(
					/** @type {typeof freshFs.lstat} */ (
						/** @type {unknown} */ (
							/**
							 * @param {string} target target
							 * @param {(err: NodeJS.ErrnoException | null, stats?: import("fs").Stats) => void} callback callback
							 * @returns {void}
							 */
							(target, callback) =>
								lstat(target, (err, stats) =>
									callback(err, err ? stats : asOnWindows(target, stats)),
								)
						)
					),
				),
			);
			FreshWatchpack = require("../lib");
		});
		const w = new FreshWatchpack({
			aggregateTimeout: 100,
		});
		/** @type {string[]} */
		const changes = [];
		w.on("change", (file) => {
			changes.push(file);
		});
		w.watch({
			directories: [path.join(fixtures, "dir")],
			startTime: second + 1100,
		});
		testHelper.tick(1000, () => {
			w.close();
			for (const spy of spies) spy.mockRestore();
			try {
				assert.ok(calls.includes(sub));
				assert.deepStrictEqual(changes, []);
				done();
			} catch (err) {
				done(err);
			}
		});
	});

	it("should not report changes to a folder watched as file when items are added", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 100,
		});
		w.on("aggregated", () => {
			done(new Error("should not fire"));
		});
		testHelper.dir("dir");
		testHelper.file("dir/a");
		testHelper.tick(1000, () => {
			testHelper.file("dir/b");
			w.watch({
				files: [path.join(fixtures, "dir")],
				startTime: Date.now(),
			});
			testHelper.tick(1000, () => {
				testHelper.file("dir/c");
				testHelper.tick(1000, () => {
					assert.strictEqual(true, true);
					// no event fired
					w.close();
					done();
				});
			});
		});
	});

	it("should report removal of file and directory if it is missing in initial scan", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes], []);
			assert.deepStrictEqual([...removals].sort(), [
				path.join(fixtures, "dir", "a"),
				path.join(fixtures, "dir", "b"),
			]);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.tick(() => {
			w.watch({
				files: [path.join(fixtures, "dir", "a")],
				directories: [path.join(fixtures, "dir", "b")],
				missing: [path.join(fixtures, "dir", "c")],
			});
		});
	});

	it("should report removal of file and directory if parent directory is missing in initial scan", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes], []);
			assert.deepStrictEqual([...removals].sort(), [
				path.join(fixtures, "dir", "a"),
				path.join(fixtures, "dir", "b"),
			]);
			w.close();
			done();
		});
		testHelper.tick(() => {
			w.watch({
				files: [path.join(fixtures, "dir", "a")],
				directories: [path.join(fixtures, "dir", "b")],
				missing: [path.join(fixtures, "dir", "c")],
			});
		});
	});

	it("should not detect file reading as change, but atomic file writes", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes].sort(), [
				path.join(fixtures, "dir", "b"),
				path.join(fixtures, "dir", "c"),
			]);
			assert.deepStrictEqual([...removals], []);
			w.close();
			done();
		});
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		testHelper.file(path.join("dir", "c"));
		testHelper.tick(1000, () => {
			w.watch({
				files: [
					path.join(fixtures, "dir", "a"),
					path.join(fixtures, "dir", "b"),
					path.join(fixtures, "dir", "c"),
				],
			});
			testHelper.tick(1000, () => {
				testHelper.accessFile(path.join("dir", "a"));
				testHelper.fileAtomic(path.join("dir", "b"));
				testHelper.file(path.join("dir", "c"));
			});
		});
	});

	it("should not detect file reading shortly after a write as change", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 300,
		});
		w.on("aggregated", () => {
			done(new Error("should not fire"));
		});
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		// An mtime off the 10ms grid keeps FS_ACCURACY at 10ms or finer, so the
		// read lands well within the 1s margin removed in #215
		const now = Date.now();
		testHelper.mtime(path.join("dir", "a"), now - (now % 10) - 3);
		testHelper.tick(() => {
			w.watch({
				files: [path.join(fixtures, "dir", "a")],
			});
			testHelper.tick(300, () => {
				testHelper.accessFile(path.join("dir", "a"));
				testHelper.tick(1000, () => {
					assert.strictEqual(true, true);
					w.close();
					done();
				});
			});
		});
	});

	it("should allow to reuse watchers when watch is called again", (done) => {
		const w = new WatchpackTest({
			aggregateTimeout: 1000,
		});
		w.on("aggregated", () => {
			assert.strictEqual(true, false);
			done(new Error("should not fire"));
		});
		testHelper.dir("dir");
		testHelper.dir("dir/b");
		testHelper.dir("dir/b/sub");
		testHelper.file("dir/b/sub/file");
		testHelper.file("dir/b/file");
		testHelper.dir("dir/b1");
		testHelper.dir("dir/b1/sub");
		testHelper.file("dir/b1/sub/file");
		testHelper.file("dir/b1/file");
		testHelper.dir("dir/b2");
		testHelper.dir("dir/b2/sub");
		testHelper.file("dir/b2/sub/file");
		testHelper.file("dir/b2/file");
		testHelper.file("dir/a");
		testHelper.file("dir/a1");
		testHelper.file("dir/a2");
		testHelper.tick(() => {
			w.watch({
				files: [
					path.join(fixtures, "dir", "a"),
					path.join(fixtures, "dir", "a1"),
				],
				directories: [
					path.join(fixtures, "dir", "b"),
					path.join(fixtures, "dir", "b1"),
				],
				missing: [
					path.join(fixtures, "dir", "c"),
					path.join(fixtures, "dir", "c1"),
				],
			});
			testHelper.tick(() => {
				w.watch({
					files: [
						path.join(fixtures, "dir", "a"),
						path.join(fixtures, "dir", "a2"),
					],
					directories: [
						path.join(fixtures, "dir", "b"),
						path.join(fixtures, "dir", "b2"),
					],
					missing: [
						path.join(fixtures, "dir", "c"),
						path.join(fixtures, "dir", "c2"),
					],
				});
				testHelper.file("dir/b1/sub/file");
				testHelper.file("dir/a1");
				testHelper.file("dir/c1");
				testHelper.tick(2000, () => {
					// no event fired
					w.close();
					done();
				});
			});
		});
	});

	let symlinksSupported = false;
	try {
		const fs = require("fs");

		fs.symlinkSync("helpers", path.join(__dirname, "fixtures"), "dir");
		fs.unlinkSync(path.join(__dirname, "fixtures"));
		symlinksSupported = true;
	} catch (_err) {
		// ignore
	}

	if (symlinksSupported) {
		describe("symlinks", () => {
			beforeEach((done) => {
				testHelper.dir("a");
				testHelper.dir(path.join("a", "b"));
				testHelper.file(path.join("a", "b", "c"));
				testHelper.file(path.join("a", "b", "d"));
				testHelper.symlinkDir("link", "a");
				testHelper.symlinkDir(path.join("a", "link"), "b");
				testHelper.symlinkFile(path.join("a", "b", "link"), "c");
				testHelper.symlinkFile(path.join("a", "b", "link2"), "link");
				testHelper.symlinkFile("link2", "link/link/link2");

				testHelper.tick(1000, done);
			});

			/**
			 * @param {string | string[]} files files
			 * @param {string | string[]} dirs dirs
			 * @param {(changes: Changes) => void} callback callback
			 * @param {() => void} ready ready callback
			 */
			function expectWatchEvent(files, dirs, callback, ready) {
				const w = new WatchpackTest({
					aggregateTimeout: 500,
					followSymlinks: true,
				});

				if (typeof files === "string") {
					files = [files];
				}

				if (typeof dirs === "string") {
					dirs = [dirs];
				}

				w.watch([...files], [...dirs], Date.now());

				let active = false;
				let closed = false;

				w.on("aggregated", (changes) => {
					w.close();
					closed = true;
					if (!active) throw new Error("Events are not expected yet");
					callback(changes);
				});

				testHelper.tick(1000, () => {
					if (closed) return;
					active = true;
					ready();
				});
			}

			it("should detect a change to the original file", (done) => {
				expectWatchEvent(
					path.join(fixtures, "link2"),
					[],
					(changes) => {
						assert.deepStrictEqual(
							[...changes],
							[path.join(fixtures, "link2")],
						);
						done();
					},
					() => {
						testHelper.file(path.join("a", "b", "c"));
					},
				);
			});

			it("should detect a change to the direct symlink", (done) => {
				expectWatchEvent(
					path.join(fixtures, "link2"),
					[],
					(changes) => {
						assert.deepStrictEqual(
							[...changes],
							[path.join(fixtures, "link2")],
						);
						done();
					},
					() => {
						testHelper.unlink("link2");
						testHelper.symlinkFile("link2", path.join("a", "b", "d"));
					},
				);
			});

			it("should detect a change to the double symlink", (done) => {
				expectWatchEvent(
					path.join(fixtures, "link2"),
					[],
					(changes) => {
						assert.deepStrictEqual(
							[...changes],
							[path.join(fixtures, "link2")],
						);
						done();
					},
					() => {
						testHelper.unlink(path.join("a", "b", "link2"));
						testHelper.symlinkFile(path.join("a", "b", "link2"), "d");
					},
				);
			});

			it("should detect a change to the directory symlink", (done) => {
				expectWatchEvent(
					path.join(fixtures, "link2"),
					[],
					(changes) => {
						assert.deepStrictEqual(
							[...changes],
							[path.join(fixtures, "link2")],
						);
						done();
					},
					() => {
						testHelper.unlink(path.join("a", "link"));
						testHelper.symlinkDir(path.join("a", "link"), path.join("b", "d"));
					},
				);
			});

			it("should detect a file change in a watched symlinked directory", (done) => {
				expectWatchEvent(
					[],
					path.join(fixtures, "link"),
					(changes) => {
						assert.deepStrictEqual([...changes], [path.join(fixtures, "link")]);
						done();
					},
					() => {
						testHelper.file(path.join("a", "b", "c"));
					},
				);
			});

			it("should detect a symlink file change in a watched symlinked directory", (done) => {
				expectWatchEvent(
					[],
					path.join(fixtures, "link"),
					(changes) => {
						assert.deepStrictEqual([...changes], [path.join(fixtures, "link")]);
						done();
					},
					() => {
						testHelper.unlink(path.join("a", "b", "link2"));
						testHelper.symlinkFile(path.join("a", "b", "link2"), "d");
					},
				);
			});

			it("should detect a symlink dir change in a watched symlinked directory", (done) => {
				expectWatchEvent(
					[],
					path.join(fixtures, "link"),
					(changes) => {
						assert.deepStrictEqual([...changes], [path.join(fixtures, "link")]);
						done();
					},
					() => {
						testHelper.unlink(path.join("a", "link"));
						testHelper.symlinkDir(path.join("a", "link"), path.join("b", "d"));
					},
				);
			});

			it("should detect a change to a symlink target file inside a watched real directory (#190)", (done) => {
				testHelper.file("ext_target");
				testHelper.symlinkFile(
					path.join("a", "b", "ext_link"),
					path.join("..", "..", "ext_target"),
				);
				testHelper.tick(2500, () => {
					expectWatchEvent(
						[],
						path.join(fixtures, "a", "b"),
						(changes) => {
							assert.deepStrictEqual(
								[...changes],
								[path.join(fixtures, "a", "b")],
							);
							done();
						},
						() => {
							testHelper.file("ext_target");
						},
					);
				});
			});

			it("should detect a change inside a symlinked directory nested in a watched real directory (#190)", (done) => {
				testHelper.dir("ext_dir");
				testHelper.file(path.join("ext_dir", "inner"));
				testHelper.symlinkDir(
					path.join("a", "b", "ext_dir_link"),
					path.join("..", "..", "ext_dir"),
				);
				testHelper.tick(2500, () => {
					expectWatchEvent(
						[],
						path.join(fixtures, "a", "b"),
						(changes) => {
							assert.deepStrictEqual(
								[...changes],
								[path.join(fixtures, "a", "b")],
							);
							done();
						},
						() => {
							testHelper.file(path.join("ext_dir", "inner"));
						},
					);
				});
			});

			it("should report the symlink path (not the resolved target) for files inside a symlinked directory (#231)", (done) => {
				testHelper.dir("ext_dir");
				testHelper.file(path.join("ext_dir", "inner"));
				testHelper.symlinkDir(
					path.join("a", "b", "ext_dir_link"),
					path.join("..", "..", "ext_dir"),
				);
				testHelper.tick(2500, () => {
					const w = new WatchpackTest({
						aggregateTimeout: 500,
						followSymlinks: true,
					});

					/** @type {string[]} */
					const fileChanges = [];
					w.on("change", (file) => {
						fileChanges.push(file);
					});

					w.watch([], [path.join(fixtures, "a", "b")], Date.now());

					testHelper.tick(1000, () => {
						testHelper.file(path.join("ext_dir", "inner"));
						testHelper.tick(2000, () => {
							const symlinkPath = path.join(
								fixtures,
								"a",
								"b",
								"ext_dir_link",
								"inner",
							);
							const resolvedPath = path.join(fixtures, "ext_dir", "inner");
							assert.ok(fileChanges.includes(symlinkPath));
							assert.ok(!fileChanges.includes(resolvedPath));
							w.close();
							done();
						});
					});
				});
			});

			it("should not recurse infinitely when a symlinked directory points to one of its ancestors (#231 cycle guard)", (done) => {
				// fixtures/a/b/cycle is a symlink to ".." (i.e. fixtures/a). Without
				// a cycle guard, descent would walk a/b/cycle -> a/b/cycle/b ->
				// a/b/cycle/b/cycle -> ... creating an unbounded chain of watchers.
				testHelper.symlinkDir(path.join("a", "b", "cycle"), "..");
				testHelper.tick(500, () => {
					const w = new WatchpackTest({
						aggregateTimeout: 500,
						followSymlinks: true,
					});

					w.watch([], [path.join(fixtures, "a", "b")], Date.now());

					testHelper.tick(2000, () => {
						// With the guard the descent stops at the cycle, so the
						// `WatcherManager` only tracks a small, bounded number of
						// `DirectoryWatcher`s. Without it, every recursion level adds
						// a new entry and the size grows into the hundreds within
						// a couple of seconds (locally observed: 2500+ at 2s).
						assert.ok(w.watcherManager.directoryWatchers.size < 10);
						w.close();
						done();
					});
				});
			});

			it("should evaluate `ignored` against the symlink path for files inside a symlinked directory (#231)", (done) => {
				testHelper.dir("ext_dir");
				testHelper.file(path.join("ext_dir", "inner"));
				testHelper.symlinkDir(
					path.join("a", "b", "ext_dir_link"),
					path.join("..", "..", "ext_dir"),
				);
				testHelper.tick(2500, () => {
					const allowedPrefix = path.join(fixtures, "a", "b");
					const allowedWithSep = allowedPrefix + path.sep;
					/** @type {string[]} */
					const ignoredQueries = [];
					const w = new WatchpackTest({
						aggregateTimeout: 500,
						followSymlinks: true,
						// Mirror issue #231 example 2: allow only the watched root, the
						// ancestors of `a/b`, `a/b` itself, and anything under it. The
						// resolved target `fixtures/ext_dir/...` lies outside this allowlist.
						ignored: (entry) => {
							ignoredQueries.push(entry);
							if (entry === allowedPrefix) return false;
							if (entry.startsWith(allowedWithSep)) return false;
							// allow ancestors of the allowed prefix so we can descend into it
							if (allowedWithSep.startsWith(entry + path.sep)) return false;
							return true;
						},
					});

					/** @type {string[]} */
					const fileChanges = [];
					w.on("change", (file) => {
						fileChanges.push(file);
					});

					w.watch([], [fixtures], Date.now());

					testHelper.tick(1000, () => {
						testHelper.file(path.join("ext_dir", "inner"));
						testHelper.tick(2000, () => {
							const symlinkPath = path.join(
								fixtures,
								"a",
								"b",
								"ext_dir_link",
								"inner",
							);
							const resolvedPath = path.join(fixtures, "ext_dir", "inner");
							assert.ok(fileChanges.includes(symlinkPath));
							assert.ok(!fileChanges.includes(resolvedPath));
							// `ignored` must have been queried with the symlink-preserving
							// path so the user's allowlist works as documented in #231.
							assert.ok(ignoredQueries.includes(symlinkPath));
							assert.ok(!ignoredQueries.includes(resolvedPath));
							w.close();
							done();
						});
					});
				});
			});

			describe("path that is not a directory yet", () => {
				const fs = require("fs");

				/** @type {import("./helpers/runner").Mock} */
				let watchSpy;

				beforeEach(() => {
					testHelper.symlinkDir("dangling", "missing");
					watchSpy = spyOn(fs, "watch");
				});

				afterEach(() => {
					watchSpy.mockRestore();
				});

				it("should wait for the target without a retry loop", (done) => {
					const link = path.join(fixtures, "dangling");
					const file = path.join(link, "file");
					const w = new WatchpackTest({ aggregateTimeout: 100 });
					w.on("change", (changed) => {
						if (changed !== file) return;
						w.close();
						done();
					});
					w.watch([file], [link]);
					testHelper.tick(1000, () => {
						// each attempt fails while the target is missing
						assert.ok(watchSpy.mock.calls.length < 20);
						testHelper.dir("missing");
						testHelper.file(path.join("missing", "file"));
					});
				});

				it("should stop retrying once the link is removed, then watch the directory created there", (done) => {
					const file = path.join(fixtures, "dangling", "file");
					const w = new WatchpackTest({ aggregateTimeout: 100 });
					w.on("change", (changed) => {
						if (changed !== file) return;
						w.close();
						done();
					});
					w.watch([file], []);
					testHelper.tick(200, () => {
						testHelper.unlink("dangling");
						// let the pending retry run once and fall back to waiting
						testHelper.tick(1500, () => {
							const calls = watchSpy.mock.calls.length;
							testHelper.tick(1500, () => {
								assert.strictEqual(watchSpy.mock.calls.length, calls);
								testHelper.dir("dangling");
								testHelper.file(path.join("dangling", "file"));
							});
						});
					});
				});

				it("should wait for a path that appears as a file to become a directory", (done) => {
					const file = path.join(fixtures, "x", "file");
					const w = new WatchpackTest({ aggregateTimeout: 100 });
					w.on("change", (changed) => {
						if (changed !== file) return;
						w.close();
						done();
					});
					w.watch([file], []);
					testHelper.tick(200, () => {
						testHelper.file("x");
						testHelper.tick(1000, () => {
							assert.ok(watchSpy.mock.calls.length < 20);
							testHelper.remove("x");
							testHelper.dir("x");
							testHelper.file(path.join("x", "file"));
						});
					});
				});

				it("should stop retrying when closed while waiting for the target", (done) => {
					const w = new WatchpackTest({ aggregateTimeout: 100 });
					w.watch([path.join(fixtures, "dangling", "file")], []);
					testHelper.tick(200, () => {
						w.close();
						const calls = watchSpy.mock.calls.length;
						testHelper.tick(1500, () => {
							assert.strictEqual(watchSpy.mock.calls.length, calls);
							done();
						});
					});
				});
			});
		});
	} else {
		it("symlinks", () => {
			assert.strictEqual(true, true);
		});
	}
});
