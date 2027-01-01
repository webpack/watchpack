"use strict";

const assert = require("assert");
const path = require("path");
const { isDeepStrictEqual } = require("util");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

/** @typedef {import("../lib/DirectoryWatcher")} DirectoryWatcher */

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
 * @param {string} directory watched directory
 * @returns {DirectoryWatcher} the directory watcher of the directory
 */
const directoryWatcherOf = (wp, directory) =>
	/** @type {DirectoryWatcher} */ (
		wp.watcherManager.directoryWatchers.get(directory)
	);

describe("Watchpack error event", () => {
	/** @type {import("./helpers/runner").Mock} */
	let errorSpy;

	beforeEach((done) => {
		errorSpy = spyOn(console, "error").mockImplementation(() => {});
		testHelper.before(done);
	});

	afterEach((done) => {
		errorSpy.mockRestore();
		testHelper.after(done);
	});

	it("logs errors when no error listener is attached", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const dir = path.join(fixtures, "dir");
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		directoryWatcherOf(wp, dir).onStatsError(new Error("stats failed"));
		assert.ok(
			errorSpy.mock.calls.some((args) =>
				isDeepStrictEqual(args, [
					"Watchpack Error (stats): Error: stats failed",
				]),
			),
		);
		wp.close();
	});

	it("emits errors to the error listener instead of logging them", async () => {
		testHelper.dir("dir");
		testHelper.file("file");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const dir = path.join(fixtures, "dir");
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		// the file and the directory share the directory watcher of fixtures
		wp.watch([dir, path.join(fixtures, "file")]);
		await isReady;
		const dirWatcher = directoryWatcherOf(wp, dir);
		const statsError = new Error("stats failed");
		const scanError = new Error("scan failed");
		dirWatcher.onStatsError(statsError);
		dirWatcher.logScanError(scanError);
		const fixturesError = new Error("fixtures failed");
		directoryWatcherOf(wp, fixtures).onStatsError(fixturesError);
		assert.deepStrictEqual(errors, [statsError, scanError, fixturesError]);
		assert.strictEqual(errorSpy.mock.calls.length, 0);
		wp.close();
	});

	it("emits errors of nested directories", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		const wp = new Watchpack({ aggregateTimeout: 50 });
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const err = new Error("nested failed");
		directoryWatcherOf(wp, path.join(fixtures, "dir", "sub")).onStatsError(err);
		assert.deepStrictEqual(errors, [err]);
		assert.strictEqual(errorSpy.mock.calls.length, 0);
		wp.close();
	});

	it("emits an error to each instance with a listener and logs it for none", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		// the same options share the watcher manager, so the directory watcher
		const options = { aggregateTimeout: 50 };
		const listening = new Watchpack(options);
		const silent = new Watchpack(options);
		/** @type {unknown[]} */
		const errors = [];
		listening.on("error", (err) => errors.push(err));
		const bothReady = Promise.all([ready(listening), ready(silent)]);
		listening.watch([dir]);
		silent.watch([dir]);
		await bothReady;
		const dirWatcher = directoryWatcherOf(listening, dir);
		assert.strictEqual(directoryWatcherOf(silent, dir), dirWatcher);
		const err = new Error("shared failed");
		dirWatcher.onStatsError(err);
		assert.deepStrictEqual(errors, [err]);
		assert.strictEqual(errorSpy.mock.calls.length, 0);

		listening.close();
		dirWatcher.onStatsError(err);
		assert.deepStrictEqual(errors, [err]);
		assert.ok(
			errorSpy.mock.calls.some((args) =>
				isDeepStrictEqual(args, [
					"Watchpack Error (stats): Error: shared failed",
				]),
			),
		);
		silent.close();
	});

	it("emits watcher errors", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const dir = path.join(fixtures, "dir");
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		const err = Object.assign(new Error("io failed"), { code: "EIO" });
		directoryWatcherOf(wp, dir).onWatcherError(err);
		assert.deepStrictEqual(errors, [err]);
		assert.strictEqual(errorSpy.mock.calls.length, 0);
		wp.close();
	});

	it("stops recovering when the error listener closes the watcher", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const dir = path.join(fixtures, "dir");
		wp.on("error", () => wp.close());
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		const { watcherManager } = wp;
		const dirWatcher = directoryWatcherOf(wp, dir);
		dirWatcher.onWatcherError(
			Object.assign(new Error("io failed"), { code: "EIO" }),
		);
		assert.strictEqual(dirWatcher.closed, true);
		// no subscription in the parent directory is left behind
		assert.deepStrictEqual([...watcherManager.directoryWatchers.keys()], []);
	});

	it("does not poll again when the error listener closes the watcher", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50, poll: 5000 });
		const dir = path.join(fixtures, "dir");
		wp.on("error", () => wp.close());
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		const dirWatcher = directoryWatcherOf(wp, dir);
		dirWatcher.onScanError(new Error("scan failed"));
		assert.strictEqual(dirWatcher.closed, true);
		assert.strictEqual(dirWatcher.timeout, undefined);
	});

	it("does not emit to an instance closed by another listener", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const options = { aggregateTimeout: 50 };
		const first = new Watchpack(options);
		const second = new Watchpack(options);
		/** @type {unknown[]} */
		const errors = [];
		first.on("error", (err) => {
			errors.push(err);
			first.close();
			second.close();
		});
		second.on("error", (err) => errors.push(err));
		const bothReady = Promise.all([ready(first), ready(second)]);
		first.watch([dir]);
		second.watch([dir]);
		await bothReady;
		const err = new Error("shared failed");
		directoryWatcherOf(first, dir).onStatsError(err);
		assert.deepStrictEqual(errors, [err]);
		assert.strictEqual(errorSpy.mock.calls.length, 0);
	});

	it("does not emit to an instance that a listener creates during delivery", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const options = { aggregateTimeout: 50 };
		const first = new Watchpack(options);
		const other = new Watchpack(options);
		/** @type {InstanceType<typeof Watchpack>[]} */
		const created = [];
		/** @type {unknown[]} */
		const errors = [];
		first.on("error", (err) => {
			errors.push(err);
			const replacement = new Watchpack(options);
			replacement.on("error", (err2) => errors.push(err2));
			replacement.watch([dir]);
			created.push(replacement);
		});
		other.on("error", (err) => errors.push(err));
		const bothReady = Promise.all([ready(first), ready(other)]);
		first.watch([dir]);
		other.watch([dir]);
		await bothReady;
		const err = new Error("shared failed");
		directoryWatcherOf(first, dir).onStatsError(err);
		assert.deepStrictEqual(errors, [err, err]);
		assert.strictEqual(created.length, 1);
		first.close();
		other.close();
		for (const wp of created) wp.close();
	});

	it("does not emit to an instance created during delivery through a parent directory", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		const dir = path.join(fixtures, "dir");
		const sub = path.join(dir, "sub");
		const options = { aggregateTimeout: 50 };
		// the child watcher of `sub` reaches `child` before the parent `dir`
		const child = new Watchpack(options);
		const parent = new Watchpack(options);
		/** @type {InstanceType<typeof Watchpack>[]} */
		const created = [];
		/** @type {string[]} */
		const received = [];
		child.on("error", () => {
			received.push("child");
			const late = new Watchpack(options);
			late.on("error", () => received.push("late"));
			late.watch([dir]);
			created.push(late);
		});
		parent.on("error", () => received.push("parent"));
		const childReady = ready(child);
		child.watch([sub]);
		await childReady;
		const parentReady = ready(parent);
		parent.watch([dir]);
		await parentReady;
		directoryWatcherOf(child, sub).onStatsError(new Error("nested failed"));
		assert.deepStrictEqual(received, ["child", "parent"]);
		child.close();
		parent.close();
		for (const wp of created) wp.close();
	});
});
