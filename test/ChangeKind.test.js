"use strict";

const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");

/** @typedef {import("../lib/DirectoryWatcher").ChangeKind} ChangeKind */

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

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
		expect(kindsOf("a")[0]).toBe("add");

		testHelper.mtime("a", Date.now() + 5000);
		await tick(500);
		expect(kindsOf("a")).toContain("change");
		expect(kindsOf("a").slice(1)).not.toContain("add");

		testHelper.file(path.join("sub", "b"));
		await tick(500);
		expect(kindsOf(path.join("sub", "b"))[0]).toBe("add");

		testHelper.dir("dir");
		await tick(500);
		expect(kindsOf("dir")).toEqual(["addDir"]);

		testHelper.remove("a");
		testHelper.remove("dir");
		await tick(500);
		expect(kindsOf("a")).toContain("unlink");
		expect(kindsOf("dir")).toEqual(["addDir", "unlinkDir"]);

		watcher.close();
	});

	it("tells a file watcher whether the file appeared or changed", async () => {
		const watcherManager = getWatcherManager({});
		const watcher =
			/** @type {import("../lib/DirectoryWatcher").Watcher<import("../lib/DirectoryWatcher").FileWatcherEvents>} */ (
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
		expect(kinds[0]).toBe("add");
		testHelper.mtime("a", Date.now() + 5000);
		await tick(500);
		expect(kinds).toContain("change");
		expect(kinds.slice(1)).not.toContain("add");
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
		expect(directoryWatcher.initialScan).toBe(true);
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
		expect(scanning(directoryWatcher)).toEqual([]);
		expect(directoryWatcher.directories.has(path.join(fixtures, "x"))).toBe(
			true,
		);
		// a watcher that is ready calls back right away
		let called = false;
		directoryWatcher.whenReady(() => {
			called = true;
		});
		expect(called).toBe(true);
		watcher.close();
	});

	it("calls back when the directory is missing", async () => {
		const watcher = getWatcherManager({}).watchDirectory(
			path.join(fixtures, "missing"),
		);
		await new Promise((resolve) => {
			watcher.directoryWatcher.whenReady(() => resolve(undefined));
		});
		expect(watcher.directoryWatcher.initialScan).toBe(false);
		watcher.close();
	});

	it("calls back when the watcher is closed during the scan", () => {
		const watcher = getWatcherManager({}).watchDirectory(fixtures);
		let called = false;
		watcher.directoryWatcher.whenReady(() => {
			called = true;
		});
		watcher.close();
		expect(called).toBe(true);
	});
});
