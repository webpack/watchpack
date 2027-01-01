"use strict";

const assert = require("assert");
const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
} = require("./helpers/runner");

/** @typedef {import("../lib/DirectoryWatcher").ChangeKind} ChangeKind */

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

setDefaultTimeout(20000);

/**
 * @param {number} ms delay
 * @returns {Promise<void>} resolves after the delay
 */
const tick = (ms) =>
	new Promise((resolve) => {
		testHelper.tick(ms, resolve);
	});

describe("change kinds", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("tells added, changed and removed files and directories apart", async () => {
		testHelper.dir("sub");
		await tick(200);
		const watcher = getWatcherManager({}).watchDirectory(fixtures);
		await new Promise((resolve) => {
			watcher.directoryWatcher.whenReady(() => resolve(undefined));
		});
		/** @type {[string, ChangeKind][]} */
		const events = [];
		watcher.on("change", (file, mtime, type, initial, kind) => {
			events.push([path.relative(fixtures, file), kind]);
		});
		/**
		 * @param {string} name a relative path
		 * @returns {ChangeKind[]} the kinds reported for it
		 */
		const kindsOf = (name) =>
			events.filter(([file]) => file === name).map(([, kind]) => kind);

		testHelper.file("a");
		await tick(500);
		assert.strictEqual(kindsOf("a")[0], "add");

		testHelper.mtime("a", Date.now() + 5000);
		await tick(500);
		assert.ok(kindsOf("a").includes("change"));
		assert.ok(!kindsOf("a").slice(1).includes("add"));

		testHelper.file(path.join("sub", "b"));
		await tick(500);
		assert.strictEqual(kindsOf(path.join("sub", "b"))[0], "add");

		testHelper.dir("dir");
		await tick(500);
		assert.deepStrictEqual(kindsOf("dir"), ["add-dir"]);

		testHelper.remove("a");
		testHelper.remove("dir");
		await tick(500);
		assert.ok(kindsOf("a").includes("unlink"));
		assert.deepStrictEqual(kindsOf("dir"), ["add-dir", "unlink-dir"]);

		watcher.close();
	});

	it("tells a file watcher whether the file appeared or changed", async () => {
		const watcherManager = getWatcherManager({});
		const watcher =
			/** @type {import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").FileWatcherEvents>} */ (
				watcherManager.watchFile(path.join(fixtures, "a"))
			);
		/** @type {string[]} */
		const kinds = [];
		watcher.on("change", (mtime, type, initial, kind) => {
			kinds.push(kind);
		});
		await tick(300);
		testHelper.file("a");
		await tick(500);
		assert.strictEqual(kinds[0], "add");
		testHelper.mtime("a", Date.now() + 5000);
		await tick(500);
		assert.ok(kinds.includes("change"));
		assert.ok(!kinds.slice(1).includes("add"));
		watcher.close();
	});
});

describe("whenReady", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("calls back once the tree is scanned", async () => {
		testHelper.dir("x");
		testHelper.dir(path.join("x", "y"));
		testHelper.dir(path.join("x", "y", "z"));
		testHelper.file(path.join("x", "y", "z", "file"));
		await tick(200);
		const watcher = getWatcherManager({}).watchDirectory(fixtures);
		const { directoryWatcher } = watcher;
		assert.strictEqual(directoryWatcher.initialScan, true);
		await new Promise((resolve) => {
			directoryWatcher.whenReady(() => resolve(undefined));
		});
		/**
		 * @param {import("../lib/DirectoryWatcher")} dw a directory watcher
		 * @returns {string[]} paths of the watchers still scanning
		 */
		const scanning = (dw) => {
			/** @type {string[]} */
			const result = dw.initialScan ? [dw.path] : [];
			for (const w of dw.directories.values()) {
				if (typeof w !== "boolean") {
					result.push(...scanning(w.directoryWatcher));
				}
			}
			return result;
		};
		assert.deepStrictEqual(scanning(directoryWatcher), []);
		assert.strictEqual(
			directoryWatcher.directories.has(path.join(fixtures, "x")),
			true,
		);
		// a watcher that is ready calls back right away
		let called = false;
		directoryWatcher.whenReady(() => {
			called = true;
		});
		assert.strictEqual(called, true);
		watcher.close();
	});

	it("calls back when the directory is missing", async () => {
		const watcher = getWatcherManager({}).watchDirectory(
			path.join(fixtures, "missing"),
		);
		await new Promise((resolve) => {
			watcher.directoryWatcher.whenReady(() => resolve(undefined));
		});
		assert.strictEqual(watcher.directoryWatcher.initialScan, false);
		watcher.close();
	});

	it("calls back once when closed while a shared nested watcher still scans", async () => {
		testHelper.dir("x");
		await tick(200);
		const watcherManager = getWatcherManager({});
		const watcher = watcherManager.watchDirectory(fixtures);
		// keeps the nested directory watcher open after the parent closes
		const other = watcherManager.watchDirectory(path.join(fixtures, "x"));
		const { directoryWatcher } = watcher;
		await new Promise((resolve) => {
			directoryWatcher.whenReady(() => resolve(undefined));
		});
		const nested = other.directoryWatcher;
		assert.notStrictEqual(
			directoryWatcher.directories.get(path.join(fixtures, "x")),
			true,
		);
		// as if the nested directory were still in its initial scan
		nested.initialScan = true;
		let calls = 0;
		directoryWatcher.whenReady(() => {
			calls++;
		});
		assert.strictEqual(calls, 0);
		// closes the directory watcher itself: on macOS the nested watcher also
		// watches in this directory, so closing `watcher` alone would keep it
		directoryWatcher.close();
		assert.strictEqual(calls, 1);
		assert.strictEqual(nested.closed, false);
		nested.initialScan = false;
		nested.flushReadyCallbacks();
		assert.strictEqual(calls, 1);
		watcher.close();
		other.close();
	});

	it("lets a callback watch the directory again when closing ends a nested scan", async () => {
		testHelper.dir("x");
		await tick(200);
		const watcherManager = getWatcherManager({});
		const watcher = watcherManager.watchDirectory(fixtures);
		const closing = watcher.directoryWatcher;
		await new Promise((resolve) => {
			closing.whenReady(() => resolve(undefined));
		});
		const entry = closing.directories.get(path.join(fixtures, "x"));
		assert.strictEqual(typeof entry, "object");
		// as if the only nested directory were still in its initial scan
		/** @type {import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").DirectoryWatcherEvents>} */ (
			entry
		).directoryWatcher.initialScan = true;
		/** @type {import("../lib/DirectoryWatcher") | undefined} */
		let replacement;
		/** @type {ReturnType<typeof watcherManager.watchDirectory> | undefined} */
		let again;
		closing.whenReady(() => {
			again = watcherManager.watchDirectory(fixtures);
			replacement = again.directoryWatcher;
		});
		// `typeof` keeps TypeScript from narrowing it for the closure above
		assert.strictEqual(typeof replacement, "undefined");
		watcher.close();
		assert.notStrictEqual(replacement, undefined);
		assert.notStrictEqual(replacement, closing);
		assert.strictEqual(
			/** @type {import("../lib/DirectoryWatcher")} */ (replacement).closed,
			false,
		);
		/** @type {NonNullable<typeof again>} */ (again).close();
	});

	it("lets a callback run on close watch the directory again", () => {
		const watcherManager = getWatcherManager({});
		const watcher = watcherManager.watchDirectory(fixtures);
		const closing = watcher.directoryWatcher;
		/** @type {import("../lib/DirectoryWatcher") | undefined} */
		let replacement;
		/** @type {ReturnType<typeof watcherManager.watchDirectory> | undefined} */
		let again;
		closing.whenReady(() => {
			again = watcherManager.watchDirectory(fixtures);
			replacement = again.directoryWatcher;
		});
		watcher.close();
		assert.notStrictEqual(replacement, undefined);
		assert.notStrictEqual(replacement, closing);
		assert.strictEqual(
			/** @type {import("../lib/DirectoryWatcher")} */ (replacement).closed,
			false,
		);
		/** @type {NonNullable<typeof again>} */ (again).close();
	});

	it("calls back when the watcher is closed during the scan", () => {
		const watcher = getWatcherManager({}).watchDirectory(fixtures);
		let called = false;
		watcher.directoryWatcher.whenReady(() => {
			called = true;
		});
		watcher.close();
		assert.strictEqual(called, true);
	});
});

describe("symlink targets", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("ignores the catch-up a target watcher sends on attach", async () => {
		testHelper.dir("in");
		testHelper.dir("out");
		testHelper.file(path.join("out", "target"));
		try {
			testHelper.symlinkFile(
				path.join("in", "link"),
				path.join(fixtures, "out", "target"),
			);
		} catch (_err) {
			// no symlinks here (Windows without the privilege)
			return;
		}
		await tick(200);
		const watcher = getWatcherManager({ followSymlinks: true }).watchDirectory(
			path.join(fixtures, "in"),
		);
		const { directoryWatcher } = watcher;
		await new Promise((resolve) => {
			directoryWatcher.whenReady(() => resolve(undefined));
		});
		await tick(300);
		const link = path.join(fixtures, "in", "link");
		const targetWatcher = directoryWatcher._symlinkTargetWatchers.get(link);
		assert.notStrictEqual(targetWatcher, undefined);
		/** @type {string[]} */
		const changed = [];
		watcher.on("change", (file) => {
			changed.push(file);
		});
		const target =
			/** @type {import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").FileWatcherEvents>} */ (
				targetWatcher
			);
		target.emit(
			"change",
			Date.now() + 10000,
			"watch (outdated on attach)",
			true,
			"change",
		);
		assert.deepStrictEqual(changed, []);
		target.emit("change", Date.now() + 20000, "change", false, "change");
		assert.deepStrictEqual(changed, [link]);
		watcher.close();
	});
});
