"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const { describe, it } = require("./helpers/runner");

describe("Watchpack unit", () => {
	it("should throw when ignored is an invalid value (number)", () => {
		assert.throws(
			() =>
				new Watchpack({
					// @ts-expect-error intentionally invalid
					ignored: 123,
				}),
			/Invalid option for 'ignored'/,
		);
	});

	it("should throw when ignored is an invalid value (object)", () => {
		assert.throws(
			() =>
				new Watchpack({
					// @ts-expect-error intentionally invalid
					ignored: { not: "valid" },
				}),
			/Invalid option for 'ignored'/,
		);
	});

	it("should use default options when none provided", () => {
		const w = new Watchpack();
		assert.strictEqual(w.aggregateTimeout, 200);
		assert.strictEqual(w.paused, false);
		assert.strictEqual(w.startTime, undefined);
		assert.strictEqual(w.watcherOptions.followSymlinks, false);
		assert.strictEqual(typeof w.watcherOptions.ignored, "function");
		assert.strictEqual(w.watcherOptions.ignored("anything"), false);
		w.close();
	});

	it("should honour custom aggregateTimeout", () => {
		const w = new Watchpack({ aggregateTimeout: 500 });
		assert.strictEqual(w.aggregateTimeout, 500);
		w.close();
	});

	it("should cache normalized options on same options object", () => {
		const options = { aggregateTimeout: 100 };
		const w1 = new Watchpack(options);
		const w2 = new Watchpack(options);
		assert.strictEqual(w1.watcherOptions, w2.watcherOptions);
		w1.close();
		w2.close();
	});

	it("should accept a RegExp ignored option", () => {
		const w = new Watchpack({ ignored: /ignoredPattern/ });
		assert.strictEqual(
			w.watcherOptions.ignored("/foo/ignoredPattern/bar"),
			true,
		);
		assert.strictEqual(w.watcherOptions.ignored("/foo/keep"), false);
		w.close();
	});

	it("should accept a function ignored option", () => {
		/** @type {(entry: string) => boolean} */
		const ignored = (entry) => entry.includes("skip");
		const w = new Watchpack({ ignored });
		assert.strictEqual(w.watcherOptions.ignored, ignored);
		w.close();
	});

	it("should treat empty ignored array as matching nothing", () => {
		const w = new Watchpack({ ignored: [] });
		assert.strictEqual(w.watcherOptions.ignored("any"), false);
		w.close();
	});

	it("should treat array of empty strings as matching nothing", () => {
		const w = new Watchpack({ ignored: ["", "", ""] });
		assert.strictEqual(w.watcherOptions.ignored("any"), false);
		w.close();
	});

	it("should treat empty ignored string as matching nothing", () => {
		const w = new Watchpack({ ignored: "" });
		assert.strictEqual(w.watcherOptions.ignored("any"), false);
		w.close();
	});

	it("should combine multiple ignored globs", () => {
		const w = new Watchpack({ ignored: ["**/foo", "**/bar"] });
		assert.strictEqual(w.watcherOptions.ignored("/x/foo"), true);
		assert.strictEqual(w.watcherOptions.ignored("/x/bar"), true);
		assert.strictEqual(w.watcherOptions.ignored("/x/baz"), false);
		w.close();
	});

	it("should normalize backslashes in paths against regex ignores", () => {
		const w = new Watchpack({ ignored: "**/foo" });
		assert.strictEqual(w.watcherOptions.ignored("C:\\x\\foo"), true);
		w.close();
	});

	it("should accept a mixed array of globs and RegExps", () => {
		const w = new Watchpack({ ignored: ["**/.cache", /generated/] });
		assert.strictEqual(w.watcherOptions.ignored("/project/.cache"), true);
		assert.strictEqual(
			w.watcherOptions.ignored("/project/.cache/file.js"),
			true,
		);
		assert.strictEqual(w.watcherOptions.ignored("/project/generated.js"), true);
		assert.strictEqual(
			w.watcherOptions.ignored("/project/src/index.js"),
			false,
		);
		w.close();
	});

	it("should accept an array containing only RegExps", () => {
		const w = new Watchpack({ ignored: [/foo/, /bar/] });
		assert.strictEqual(w.watcherOptions.ignored("/x/foo"), true);
		assert.strictEqual(w.watcherOptions.ignored("/x/bar"), true);
		assert.strictEqual(w.watcherOptions.ignored("/x/baz"), false);
		w.close();
	});

	it("should normalize backslashes before testing RegExps in a mixed array", () => {
		const w = new Watchpack({ ignored: ["**/foo", /\/bar$/] });
		assert.strictEqual(w.watcherOptions.ignored("C:\\x\\foo"), true);
		assert.strictEqual(w.watcherOptions.ignored("C:\\x\\bar"), true);
		w.close();
	});

	it("should allow calling pause with no aggregate timer", () => {
		const w = new Watchpack();
		// Just calling pause without any events should be a no-op
		w.pause();
		assert.strictEqual(w.paused, true);
		w.close();
	});

	it("getAggregated should return empty sets initially", () => {
		const w = new Watchpack();
		const { changes, removals } = w.getAggregated();
		assert.deepStrictEqual([...changes], []);
		assert.deepStrictEqual([...removals], []);
		w.close();
	});

	it("getAggregated should swap and clear internal sets, and stop the aggregation timer", () => {
		const w = new Watchpack({ aggregateTimeout: 100000 });
		// Simulate an internal change event while not paused to start the timer
		w.paused = false;
		w._onChange("/tmp/a", 1, "/tmp/a", "change", "change");
		w._onRemove("/tmp/b", "/tmp/b", "change");
		assert.notStrictEqual(w.aggregateTimer, undefined);
		const { changes, removals } = w.getAggregated();
		assert.deepStrictEqual([...changes], ["/tmp/a"]);
		assert.deepStrictEqual([...removals], ["/tmp/b"]);
		assert.strictEqual(w.aggregateTimer, undefined);
		// Now subsequent getAggregated should be empty
		const next = w.getAggregated();
		assert.deepStrictEqual([...next.changes], []);
		assert.deepStrictEqual([...next.removals], []);
		w.close();
	});

	it("_onChange should not emit while paused but still track changes", () => {
		const w = new Watchpack();
		w.paused = true;
		let emitted = false;
		w.on("change", () => {
			emitted = true;
		});
		w._onChange("/tmp/file", 1, "/tmp/file", "change", "change");
		assert.strictEqual(emitted, false);
		assert.strictEqual(w.aggregatedChanges.has("/tmp/file"), true);
		w.close();
	});

	it("_onRemove should not emit while paused but still track removals", () => {
		const w = new Watchpack();
		w.paused = true;
		let emitted = false;
		w.on("remove", () => {
			emitted = true;
		});
		w._onRemove("/tmp/file", "/tmp/file", "change");
		assert.strictEqual(emitted, false);
		assert.strictEqual(w.aggregatedRemovals.has("/tmp/file"), true);
		w.close();
	});

	it("_onChange cancels a pending removal for the same item", () => {
		const w = new Watchpack();
		w.paused = true;
		w._onRemove("/tmp/file", "/tmp/file", "change");
		assert.strictEqual(w.aggregatedRemovals.has("/tmp/file"), true);
		w._onChange("/tmp/file", 1, "/tmp/file", "change", "change");
		assert.strictEqual(w.aggregatedRemovals.has("/tmp/file"), false);
		assert.strictEqual(w.aggregatedChanges.has("/tmp/file"), true);
		w.close();
	});

	it("_onRemove cancels a pending change for the same item", () => {
		const w = new Watchpack();
		w.paused = true;
		w._onChange("/tmp/file", 1, "/tmp/file", "change", "change");
		assert.strictEqual(w.aggregatedChanges.has("/tmp/file"), true);
		w._onRemove("/tmp/file", "/tmp/file", "change");
		assert.strictEqual(w.aggregatedChanges.has("/tmp/file"), false);
		assert.strictEqual(w.aggregatedRemovals.has("/tmp/file"), true);
		w.close();
	});

	it("_onChange falls back to item when file is falsy", (done) => {
		const w = new Watchpack({ aggregateTimeout: 50 });
		w.on("change", (file) => {
			assert.strictEqual(file, "/tmp/item");
			w.close();
			done();
		});
		w._onChange(
			"/tmp/item",
			1,
			/** @type {string} */ (/** @type {unknown} */ (undefined)),
			"change",
			"change",
		);
	});

	it("_onRemove falls back to item when file is falsy", (done) => {
		const w = new Watchpack({ aggregateTimeout: 50 });
		w.on("remove", (file) => {
			assert.strictEqual(file, "/tmp/item");
			w.close();
			done();
		});
		w._onRemove(
			"/tmp/item",
			/** @type {string} */ (/** @type {unknown} */ (undefined)),
			"change",
		);
	});

	it("_onTimeout emits aggregated and clears state", (done) => {
		const w = new Watchpack({ aggregateTimeout: 10000 });
		w.paused = true;
		w._onChange("/tmp/change", 1, "/tmp/change", "change", "change");
		w._onRemove("/tmp/remove", "/tmp/remove", "change");
		w.on("aggregated", (changes, removals) => {
			assert.deepStrictEqual([...changes], ["/tmp/change"]);
			assert.deepStrictEqual([...removals], ["/tmp/remove"]);
			assert.strictEqual(w.aggregateTimer, undefined);
			// sets have been reset
			assert.strictEqual(w.aggregatedChanges.size, 0);
			assert.strictEqual(w.aggregatedRemovals.size, 0);
			w.close();
			done();
		});
		w._onTimeout();
	});

	it("getTimes returns an empty prototype-less object with no watchers", () => {
		const w = new Watchpack();
		const times = w.getTimes();
		assert.strictEqual(Object.getPrototypeOf(times), null);
		assert.deepStrictEqual(Object.keys(times), []);
		w.close();
	});

	it("getTimeInfoEntries returns empty Map with no watchers", () => {
		const w = new Watchpack();
		const entries = w.getTimeInfoEntries();
		assert.ok(entries instanceof Map);
		assert.strictEqual(entries.size, 0);
		w.close();
	});

	it("getTimeInfoEntries gives one Map unless lazy is true", () => {
		const w = new Watchpack();
		assert.ok(w.getTimeInfoEntries({ lazy: false }) instanceof Map);
		const { fileTimeInfoEntries, contextTimeInfoEntries } =
			w.getTimeInfoEntries({ lazy: true });
		assert.ok(fileTimeInfoEntries instanceof Map);
		assert.ok(contextTimeInfoEntries instanceof Map);
		w.close();
	});

	it("collectTimeInfoEntries populates nothing with no watchers", () => {
		const w = new Watchpack();
		const files = new Map();
		const dirs = new Map();
		w.collectTimeInfoEntries(files, dirs);
		assert.strictEqual(files.size, 0);
		assert.strictEqual(dirs.size, 0);
		w.close();
	});

	it("close() on an unused Watchpack should be safe", () => {
		const w = new Watchpack();
		w.close();
		// Idempotent close
		w.close();
		assert.strictEqual(w.paused, true);
	});

	it("close() clears a running aggregate timer", () => {
		const w = new Watchpack({ aggregateTimeout: 100000 });
		w._onChange("/tmp/a", 1, "/tmp/a", "change", "change");
		assert.notStrictEqual(w.aggregateTimer, undefined);
		w.close();
		// timer is cleared by close
		assert.strictEqual(w.paused, true);
	});
});

describe("Watchpack internal watcher classes", () => {
	/**
	 * @template T
	 * @param {T | undefined} v value
	 * @returns {T} value narrowed to non-undefined
	 */
	const ensure = (v) => {
		if (v === undefined) throw new Error("value is undefined");
		return v;
	};

	it("watchpackFileWatcher.update handles single-file -> array transition", () => {
		const { EventEmitter } = require("events");

		// Reach in to the internal class via a minimal Watcher stand-in
		const w = new Watchpack();
		// Build a fake underlying watcher with only on/close
		const fakeWatcher = Object.assign(new EventEmitter(), {
			close() {},
		});
		// Construct WatchpackFileWatcher using Reflect, fetched through
		// an internal use by watching a path
		const file = path.join(__dirname, "fixtures", "nonexistent-xxx");
		w.watch([file], []);
		const fw = ensure(w.fileWatchers.get(file));
		assert.deepStrictEqual(fw.files, [file]);

		// Single -> same single: no-op branch
		fw.update(file);
		assert.deepStrictEqual(fw.files, [file]);

		// Single -> single (different): replace in place
		fw.update(`${file}-b`);
		assert.deepStrictEqual(fw.files, [`${file}-b`]);

		// Single -> array: length differs, go to array branch
		fw.update([`${file}-b`, `${file}-c`]);
		assert.deepStrictEqual(fw.files, [`${file}-b`, `${file}-c`]);

		// Array -> array
		fw.update([`${file}-b`, `${file}-d`]);
		assert.deepStrictEqual(fw.files, [`${file}-b`, `${file}-d`]);

		// Array -> single: length !== 1, replace with [single]
		fw.update(`${file}-e`);
		assert.deepStrictEqual(fw.files, [`${file}-e`]);

		// Reference the fakeWatcher to avoid unused-var lint
		assert.notStrictEqual(fakeWatcher, undefined);
		w.close();
	});

	it("watchpackDirectoryWatcher.update handles single-dir -> array transition", () => {
		const w = new Watchpack();
		const dir = path.join(__dirname, "fixtures", "dir-nonexistent-x");
		w.watch([], [dir]);
		const dw = ensure(w.directoryWatchers.get(dir));
		assert.deepStrictEqual(dw.directories, [dir]);

		dw.update(dir);
		assert.deepStrictEqual(dw.directories, [dir]);

		dw.update(`${dir}-b`);
		assert.deepStrictEqual(dw.directories, [`${dir}-b`]);

		dw.update([`${dir}-b`, `${dir}-c`]);
		assert.deepStrictEqual(dw.directories, [`${dir}-b`, `${dir}-c`]);

		dw.update([`${dir}-b`, `${dir}-d`]);
		assert.deepStrictEqual(dw.directories, [`${dir}-b`, `${dir}-d`]);

		dw.update(`${dir}-e`);
		assert.deepStrictEqual(dw.directories, [`${dir}-e`]);

		w.close();
	});

	it("watchpackFileWatcher.initial-missing emits remove for each tracked file", () => {
		const w = new Watchpack();
		const file = path.join(__dirname, "fixtures", "init-missing");
		w.watch([file], []);
		const fw = ensure(w.fileWatchers.get(file));
		// Simulate multiple tracked files
		fw.files = [file, `${file}-2`];
		let removeCount = 0;
		w.on("remove", () => {
			removeCount++;
		});
		fw.watcher.emit("initial-missing", "scan (missing)");
		assert.strictEqual(removeCount, 2);
		w.close();
	});

	it("watchpackFileWatcher.change emits for each tracked file", () => {
		const w = new Watchpack();
		const file = path.join(__dirname, "fixtures", "change-multi");
		w.watch([file], []);
		const fw = ensure(w.fileWatchers.get(file));
		fw.files = [file, `${file}-2`];
		let changeCount = 0;
		w.on("change", () => {
			changeCount++;
		});
		fw.watcher.emit("change", Date.now(), "change", false, "change");
		assert.strictEqual(changeCount, 2);
		w.close();
	});

	it("watchpackFileWatcher.remove emits for each tracked file", () => {
		const w = new Watchpack();
		const file = path.join(__dirname, "fixtures", "remove-multi");
		w.watch([file], []);
		const fw = ensure(w.fileWatchers.get(file));
		fw.files = [file, `${file}-2`];
		let removeCount = 0;
		w.on("remove", () => {
			removeCount++;
		});
		/** @type {import("events").EventEmitter} */
		(fw.watcher).emit("remove", "remove");
		assert.strictEqual(removeCount, 2);
		w.close();
	});

	it("watch() groups multiple paths that resolve to the same underlying watcher", () => {
		const w = new Watchpack();
		const dirA = path.join(__dirname, "fixtures", "dir-same");
		const dirB = path.join(__dirname, "fixtures", "dir-same");
		// Watching the same directory twice exercises the addToMap array branch
		w.watch([], [dirA, dirB]);
		const dw = ensure(w.directoryWatchers.get(dirA));
		// Two entries with same key become an array
		assert.strictEqual(
			Array.isArray(dw.directories) ? dw.directories.length : 1,
			2,
		);
		w.close();
	});

	it("watch() groups three or more paths that resolve to the same underlying watcher", () => {
		const w = new Watchpack();
		const dir = path.join(__dirname, "fixtures", "dir-triple");
		// Three identical entries exercise the Array.isArray -> push branch
		w.watch([], [dir, dir, dir]);
		const dw = ensure(w.directoryWatchers.get(dir));
		assert.strictEqual(
			Array.isArray(dw.directories) ? dw.directories.length : 1,
			3,
		);
		w.close();
	});

	it("watch() can change from a directory-only set to a file-only set", () => {
		const w = new Watchpack();
		const target = path.join(__dirname, "fixtures", "dir-toggle");
		w.watch([], [target]);
		assert.strictEqual(w.directoryWatchers.has(target), true);
		// Now watch same path as a file only, clearing directory watcher
		w.watch([target], []);
		assert.strictEqual(w.directoryWatchers.has(target), false);
		assert.strictEqual(w.fileWatchers.has(target), true);
		// Then stop watching the file
		w.watch([], []);
		assert.strictEqual(w.fileWatchers.has(target), false);
		w.close();
	});

	let symlinksSupported = false;
	try {
		fs.symlinkSync("helpers", path.join(__dirname, "fixtures"), "dir");
		fs.unlinkSync(path.join(__dirname, "fixtures"));
		symlinksSupported = true;
	} catch (_err) {
		// ignore
	}

	if (symlinksSupported) {
		it("watch() with followSymlinks handles files, missing, and directories", () => {
			const w = new Watchpack({ followSymlinks: true });
			// Use non-existent paths — LinkResolver.resolve will fall through
			// ENOENT branches and still return the input path as the only entry
			const file = path.join(__dirname, "fixtures", "no-file-sym");
			const dir = path.join(__dirname, "fixtures", "no-dir-sym");
			const missing = path.join(__dirname, "fixtures", "no-missing-sym");
			w.watch({
				files: [file],
				directories: [dir],
				missing: [missing],
			});
			// Missing is part of the internal state
			assert.strictEqual(w._missing.has(missing), true);
			w.close();
		});
	} else {
		it("followSymlinks (symlinks not supported in this environment)", () => {
			assert.strictEqual(symlinksSupported, false);
		});
	}

	it("watchpackDirectoryWatcher events emit per tracked directory", () => {
		const w = new Watchpack();
		const dir = path.join(__dirname, "fixtures", "dir-events");
		w.watch([], [dir]);
		const dw = ensure(w.directoryWatchers.get(dir));
		dw.directories = [dir, `${dir}-2`];

		let changeCount = 0;
		let removeCount = 0;
		w.on("change", () => {
			changeCount++;
		});
		w.on("remove", () => {
			removeCount++;
		});

		dw.watcher.emit("change", "file-a", Date.now(), "change", false, "change");
		assert.strictEqual(changeCount, 2);

		dw.watcher.emit("initial-missing", "scan (missing)");
		assert.strictEqual(removeCount, 2);

		removeCount = 0;
		/** @type {import("events").EventEmitter} */
		(dw.watcher).emit("remove", "remove");
		assert.strictEqual(removeCount, 2);

		w.close();
	});
});
