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
 * @param {string} kind kind of change to wait for
 * @returns {Promise<unknown[]>} resolves with the arguments of the change event of that kind
 */
const changeOfKind = (wp, kind) =>
	new Promise((resolve) => {
		/**
		 * @param {...unknown} args arguments
		 */
		const listener = (...args) => {
			if (args[3] !== kind) return;
			wp.removeListener("change", listener);
			resolve(args);
		};
		wp.on("change", listener);
	});

describe("alwaysStat", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("does not pass stats by default", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const added = changeOfKind(wp, "add");
		testHelper.file(path.join("dir", "a"));
		const args = await added;
		assert.strictEqual(args.length, 4);
		wp.close();
	});

	it("passes the stats of added files and directories, none for removals", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50, alwaysStat: true });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;

		const added = changeOfKind(wp, "add");
		testHelper.file(path.join("dir", "a"));
		const [file, , , , stats] = await added;
		assert.strictEqual(file, path.join(fixtures, "dir", "a"));
		assert.strictEqual(
			/** @type {import("fs").Stats} */ (stats).isFile(),
			true,
		);

		const addedDir = changeOfKind(wp, "add-dir");
		testHelper.dir(path.join("dir", "sub"));
		const [, , , , dirStats] = await addedDir;
		assert.strictEqual(
			/** @type {import("fs").Stats} */ (dirStats).isDirectory(),
			true,
		);

		const removed = changeOfKind(wp, "unlink");
		testHelper.remove(path.join("dir", "a"));
		const removedArgs = await removed;
		assert.strictEqual(removedArgs.length, 5);
		assert.strictEqual(removedArgs[4], undefined);
		wp.close();
	});

	it("passes the stats of what exists with ignoreInitial: false", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = new Watchpack({
			aggregateTimeout: 50,
			alwaysStat: true,
			ignoreInitial: false,
		});
		const added = changeOfKind(wp, "add");
		wp.watch([path.join(fixtures, "dir")]);
		const [file, , , , stats] = await added;
		assert.strictEqual(file, path.join(fixtures, "dir", "a"));
		assert.strictEqual(
			/** @type {import("fs").Stats} */ (stats).isFile(),
			true,
		);
		wp.close();
	});

	it("passes no stats for a path that is gone before it is stat'ed", () => {
		const wp = new Watchpack({ alwaysStat: true });
		/** @type {unknown[][]} */
		const seen = [];
		wp.on("change", (...args) => seen.push(args));
		const gone = path.join(fixtures, "gone");
		// what the watchers report for a file removed right after it changed
		/** @type {{ _onChange: (item: string, mtime: number, file: string, type: string, kind: string) => void }} */
		(/** @type {unknown} */ (wp))._onChange(gone, 1, gone, "change", "change");
		assert.deepStrictEqual(seen, [[gone, 1, "change", "change", undefined]]);
		wp.close();
	});
});
