"use strict";

const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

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

describe("ignoreInitial", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("reports nothing that exists by default", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		expect(events).toEqual([]);
		wp.close();
	});

	it("reports what exists as added before ready with ignoreInitial: false", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		testHelper.file("file");
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir"), path.join(fixtures, "file")]);
		await isReady;
		expect(events.sort()).toEqual(
			[
				`add ${path.join("dir", "a")}`,
				`add ${path.join("dir", "sub", "b")}`,
				`add-dir ${path.join("dir", "sub")}`,
				"add file",
			].sort(),
		);
		wp.close();
	});

	it("lets a startTime passed to watch() take precedence", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")], { startTime: Date.now() + 10000 });
		await isReady;
		expect(events).toEqual([]);
		wp.close();
	});

	it("reports only the paths a later watch() call adds", async () => {
		testHelper.dir("dir");
		testHelper.dir("other");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("other", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		expect(events).toEqual([`add ${path.join("dir", "a")}`]);
		events.length = 0;
		isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir"), path.join(fixtures, "other")]);
		await isReady;
		expect(events).toEqual([`add ${path.join("other", "b")}`]);
		wp.close();
	});

	it("reports a file a later watch() call adds next to a watched one", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
		const events = record(wp);
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "dir", "a")] });
		await isReady;
		expect(events).toEqual([`add ${path.join("dir", "a")}`]);
		events.length = 0;
		isReady = ready(wp);
		wp.watch({
			files: [path.join(fixtures, "dir", "a"), path.join(fixtures, "dir", "b")],
		});
		await isReady;
		expect(events).toEqual([`add ${path.join("dir", "b")}`]);
		wp.close();
	});

	it("reports the content of a directory a later watch() call adds when it was scanned already", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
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
		expect(events.sort()).toEqual(
			[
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
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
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
		expect(events).toEqual([`add ${path.join("dir", "sub")}`]);
		wp.close();
	});

	it("stops reporting known entries when closed by a listener", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub2"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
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
		expect(kinds).toEqual(["add-dir"]);
	});

	it("reports no known entries when closed right after watch()", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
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
		expect(events).toEqual([]);
	});

	it("stops reporting known files when closed by a listener", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "b"));
		testHelper.file(path.join("dir", "c"));
		const wp = new Watchpack({ aggregateTimeout: 50, ignoreInitial: false });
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
		expect(kinds).toEqual(["add"]);
	});
});
