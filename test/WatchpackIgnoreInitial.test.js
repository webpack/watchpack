"use strict";

const assert = require("assert");
const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

setDefaultTimeout(20000);

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves on the next "ready" event
 */
const ready = (wp) =>
	new Promise((resolve) => {
		wp.once("ready", () => resolve(undefined));
	});

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {string[]} "kind path" of each change event, paths relative to the fixtures
 */
const record = (wp) => {
	/** @type {string[]} */
	const events = [];
	wp.on("change", (file, mtime, type, kind) => {
		events.push(`${kind} ${path.relative(fixtures, file)}`);
	});
	return events;
};

/** @type {InstanceType<typeof Watchpack>[]} */
let created = [];
let settled = false;

/**
 * Creates a Watchpack that is closed after the test, also when it fails, so
 * that one failure does not leave watchers open for the tests after it.
 * Before the first one of a test, waits for the events of the files the test
 * just created: macOS can report them after watching starts, as changes.
 * @param {import("../lib").WatchOptions} options options
 * @returns {Promise<InstanceType<typeof Watchpack>>} the watchpack
 */
const watchpack = async (options) => {
	if (!settled) {
		settled = true;
		await new Promise((resolve) => {
			setTimeout(resolve, 1000);
		});
	}
	const wp = new Watchpack(options);
	created.push(wp);
	return wp;
};

describe("ignoreInitial", () => {
	beforeEach((done) => {
		created = [];
		settled = false;
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		testHelper.after(done);
	});

	it("reports nothing that exists by default", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50 });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("reports what exists as added before ready with ignoreInitial: false", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		testHelper.file("file");
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir"), path.join(fixtures, "file")]);
		await isReady;
		assert.deepStrictEqual(
			events.sort(),
			[
				"add-dir dir",
				`add ${path.join("dir", "a")}`,
				`add ${path.join("dir", "sub", "b")}`,
				`add-dir ${path.join("dir", "sub")}`,
				"add file",
			].sort(),
		);
		wp.close();
	});

	it("reports an empty watched directory itself as added", async () => {
		testHelper.dir("empty");
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch({ directories: [path.join(fixtures, "empty")] });
		await isReady;
		assert.deepStrictEqual(events, ["add-dir empty"]);
		wp.close();
	});

	it("reports the watched directory itself to a watcher that attaches after its scan", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		// the same options object shares the directory watcher and its scan
		const options = { aggregateTimeout: 50, ignoreInitial: false };
		const wp1 = await watchpack(options);
		let isReady = ready(wp1);
		wp1.watch({ directories: [path.join(fixtures, "dir")] });
		await isReady;
		const wp2 = await watchpack(options);
		const events = record(wp2);
		isReady = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, [
			"add-dir dir",
			`add ${path.join("dir", "a")}`,
		]);
		wp1.close();
		wp2.close();
	});

	it("does not report a missing watched directory as added", async () => {
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch({ directories: [path.join(fixtures, "missing")] });
		await isReady;
		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("lets a startTime passed to watch() take precedence", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")], { startTime: Date.now() + 10000 });
		await isReady;
		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("reports only the paths a later watch() call adds", async () => {
		testHelper.dir("dir");
		testHelper.dir("other");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("other", "b"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		// the watched directory itself first, as chokidar reports it
		assert.deepStrictEqual(events, [
			"add-dir dir",
			`add ${path.join("dir", "a")}`,
		]);
		events.length = 0;
		isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir"), path.join(fixtures, "other")]);
		await isReady;
		assert.deepStrictEqual(events, [
			"add-dir other",
			`add ${path.join("other", "b")}`,
		]);
		wp.close();
	});

	it("reports a file a later watch() call adds next to a watched one", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		assert.deepStrictEqual(events, [`add ${path.join("dir", "a")}`]);
		events.length = 0;
		isReady = ready(wp);
		wp.watch({
			files: [path.join(fixtures, "dir", "a"), path.join(fixtures, "dir", "b")],
		});
		await isReady;
		assert.deepStrictEqual(events, [`add ${path.join("dir", "b")}`]);
		wp.close();
	});

	it("reports the content of a directory a later watch() call adds when it was scanned already", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		events.length = 0;
		isReady = ready(wp);
		wp.watch({
			files: [path.join(fixtures, "dir", "a")],
			directories: [path.join(fixtures, "dir")],
		});
		await isReady;
		assert.deepStrictEqual(
			events.sort(),
			[
				"add-dir dir",
				`add ${path.join("dir", "a")}`,
				`add ${path.join("dir", "sub", "b")}`,
				`add-dir ${path.join("dir", "sub")}`,
			].sort(),
		);
		wp.close();
	});

	it("reports a directory passed in files by a later watch() call", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		events.length = 0;
		isReady = ready(wp);
		wp.watch({
			files: [
				path.join(fixtures, "dir", "a"),
				path.join(fixtures, "dir", "sub"),
				path.join(fixtures, "dir", "missing"),
			],
		});
		await isReady;
		assert.deepStrictEqual(events, [`add ${path.join("dir", "sub")}`]);
		wp.close();
	});

	it("stops reporting known entries when closed by a listener", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub2"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		/** @type {string[]} */
		const kinds = [];
		wp.on("change", (file, mtime, type, kind) => {
			kinds.push(kind);
			wp.close();
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(kinds, ["add-dir"]);
	});

	it("reports no known entries when closed right after watch()", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		const events = record(wp);
		wp.watch({
			files: [path.join(fixtures, "dir", "a")],
			directories: [path.join(fixtures, "dir")],
		});
		wp.close();
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, []);
	});

	it("stops reporting known files when closed by a listener", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		testHelper.file(path.join("dir", "c"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		/** @type {string[]} */
		const kinds = [];
		wp.on("change", (file, mtime, type, kind) => {
			kinds.push(kind);
			// the directory itself comes first
			if (kind === "add") wp.close();
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(kinds, ["add-dir", "add"]);
	});

	it("reports what a scan found before a watcher attached during it", async () => {
		testHelper.dir("dir");
		for (const name of ["a", "b", "c", "d"]) {
			testHelper.file(path.join("dir", name));
		}
		// the same options object shares the directory watcher and its scan
		const options = { aggregateTimeout: 50, ignoreInitial: false };
		const wp1 = await watchpack(options);
		const wp2 = await watchpack(options);
		const events = record(wp2);
		const isReady = ready(wp2);
		wp1.once("change", () => {
			wp2.watch([path.join(fixtures, "dir")]);
		});
		wp1.watch([path.join(fixtures, "dir")]);
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(
			events.sort(),
			[
				...["a", "b", "c", "d"].map((name) => `add ${path.join("dir", name)}`),
				"add-dir dir",
			].sort(),
		);
		wp1.close();
		wp2.close();
	});

	it("reports a file once to a watcher that attached while the scan reported it", async () => {
		testHelper.dir("dir");
		for (const name of ["a", "b", "c"]) {
			testHelper.file(path.join("dir", name));
		}
		const options = { aggregateTimeout: 50, ignoreInitial: false };
		const wp1 = await watchpack(options);
		const wp2 = await watchpack(options);
		const events = record(wp2);
		const isReady = ready(wp2);
		// the scan tells the watcher of the file first, then the directory's
		wp1.once("change", () => {
			wp2.watch([path.join(fixtures, "dir")]);
		});
		wp1.watch({ files: [path.join(fixtures, "dir", "b")] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(
			events.sort(),
			[
				...["a", "b", "c"].map((name) => `add ${path.join("dir", name)}`),
				"add-dir dir",
			].sort(),
		);
		wp1.close();
		wp2.close();
	});

	it("reports a known file watched in other casing where names ignore case", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		let isReady = ready(wp);
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await isReady;
		const directoryWatcher = /** @type {{ caseInsensitive?: boolean }} */ (
			wp.watcherManager.directoryWatchers.get(path.join(fixtures, "dir"))
		);
		// as learned on a case-insensitive file system
		directoryWatcher.caseInsensitive = true;
		const events = record(wp);
		isReady = ready(wp);
		wp.watch({
			files: [path.join(fixtures, "dir", "A")],
			directories: [path.join(fixtures, "dir")],
		});
		await isReady;
		assert.ok(events.includes(`add ${path.join("dir", "A")}`));
		wp.close();
	});

	it("reports a known directory watched in other casing where names ignore case", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		const directoryWatcher = /** @type {{ caseInsensitive?: boolean }} */ (
			wp.watcherManager.directoryWatchers.get(path.join(fixtures, "dir"))
		);
		// as learned on a case-insensitive file system
		directoryWatcher.caseInsensitive = true;
		const events = record(wp);
		/** @type {string[]} */
		const removed = [];
		wp.on("remove", (item) => removed.push(item));
		isReady = ready(wp);
		wp.watch({
			files: [
				path.join(fixtures, "dir", "a"),
				path.join(fixtures, "dir", "SUB"),
			],
		});
		await isReady;
		await new Promise((resolve) => {
			setImmediate(resolve);
		});
		assert.ok(events.includes(`add ${path.join("dir", "SUB")}`));
		assert.deepStrictEqual(removed, []);
		wp.close();
	});
});
