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

/** @typedef {import("../lib").WatchOptions} WatchOptions */

/**
 * @param {WatchOptions} a options of one instance
 * @param {WatchOptions} b options of another instance
 * @returns {boolean} true when both instances share their directory watchers
 */
const shared = (a, b) => {
	const first = new Watchpack(a);
	const second = new Watchpack(b);
	const result = first.watcherManager === second.watcherManager;
	first.close();
	second.close();
	return result;
};

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves on the next "ready" event
 */
const ready = (wp) =>
	new Promise((resolve) => {
		wp.once("ready", () => resolve(undefined));
	});

describe("Watchpack instances with equal options", () => {
	it("share their directory watchers", () => {
		assert.strictEqual(
			shared({ aggregateTimeout: 50 }, { aggregateTimeout: 100 }),
			true,
		);
		assert.strictEqual(
			shared({}, { followSymlinks: false, persistent: true }),
			true,
		);
		assert.strictEqual(
			shared(
				{ ignored: ["**/node_modules", /\.git/], poll: 100 },
				{ ignored: ["**/node_modules", /\.git/], poll: 100 },
			),
			true,
		);
		assert.strictEqual(
			shared({ ignored: /\.git/i }, { ignored: /\.git/i }),
			true,
		);
		assert.strictEqual(
			shared({ ignored: "**/dist" }, { ignored: "**/dist" }),
			true,
		);
	});

	it("do not share them with different options", () => {
		assert.strictEqual(shared({}, { followSymlinks: true }), false);
		assert.strictEqual(shared({}, { poll: true }), false);
		assert.strictEqual(shared({ poll: 100 }, { poll: 200 }), false);
		assert.strictEqual(shared({}, { persistent: false }), false);
		assert.strictEqual(shared({}, { ignorePermissionErrors: false }), false);
		assert.strictEqual(shared({ ignored: "a" }, { ignored: "b" }), false);
		assert.strictEqual(shared({ ignored: ["a"] }, { ignored: "a" }), false);
		assert.strictEqual(shared({ ignored: [/a/] }, { ignored: [/b/] }), false);
		assert.strictEqual(shared({ ignored: /a/ }, { ignored: /a/i }), false);
	});

	it("do not share them when ignored cannot be compared", () => {
		const ignored = () => false;
		assert.strictEqual(shared({ ignored }, { ignored }), false);
		// `test` of a global regexp depends on its `lastIndex`
		assert.strictEqual(shared({ ignored: /a/g }, { ignored: /a/g }), false);
		assert.strictEqual(shared({ ignored: [/a/y] }, { ignored: [/a/y] }), false);
		assert.strictEqual(shared({ ignored: [/a/g] }, { ignored: [/b/g] }), false);
		assert.strictEqual(shared({ ignored: [/a/g] }, { ignored: [] }), false);
		// not an item the types allow, which ignored still takes
		const items = /** @type {string[]} */ (/** @type {unknown} */ ([ignored]));
		assert.strictEqual(shared({ ignored: items }, { ignored: items }), false);
	});

	describe("on a rebuild", () => {
		beforeEach((done) => {
			testHelper.before(done);
		});

		afterEach((done) => {
			testHelper.after(done);
		});

		it("keep the watchers of subdirectories when the old instance closes first", async () => {
			testHelper.dir("dir");
			testHelper.dir(path.join("dir", "sub"));
			testHelper.file(path.join("dir", "sub", "a"));
			const dir = path.join(fixtures, "dir");
			const sub = path.join(dir, "sub");
			const old = new Watchpack({ aggregateTimeout: 50 });
			let isReady = ready(old);
			old.watch({ directories: [dir], startTime: Date.now() });
			await isReady;
			const { directoryWatchers } = old.watcherManager;
			const subWatcher = directoryWatchers.get(sub);
			assert.notStrictEqual(subWatcher, undefined);
			// a tool that creates the options again on each rebuild
			const wp = new Watchpack({ aggregateTimeout: 50 });
			isReady = ready(wp);
			wp.watch({ directories: [dir], startTime: Date.now() });
			old.close();
			await isReady;
			assert.strictEqual(directoryWatchers.get(sub), subWatcher);
			assert.strictEqual(
				/** @type {{ closed: boolean }} */ (subWatcher).closed,
				false,
			);
			const changed = new Promise((resolve) => {
				wp.once("change", resolve);
			});
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "a"));
			});
			assert.strictEqual(await changed, path.join(sub, "a"));
			wp.close();
		});
	});
});
