"use strict";

const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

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
		expect(shared({ aggregateTimeout: 50 }, { aggregateTimeout: 100 })).toBe(
			true,
		);
		expect(shared({}, { followSymlinks: false, persistent: true })).toBe(true);
		expect(
			shared(
				{ ignored: ["**/node_modules", /\.git/], poll: 100 },
				{ ignored: ["**/node_modules", /\.git/], poll: 100 },
			),
		).toBe(true);
		expect(shared({ ignored: /\.git/i }, { ignored: /\.git/i })).toBe(true);
		expect(shared({ ignored: "**/dist" }, { ignored: "**/dist" })).toBe(true);
	});

	it("do not share them with different options", () => {
		expect(shared({}, { followSymlinks: true })).toBe(false);
		expect(shared({}, { poll: true })).toBe(false);
		expect(shared({ poll: 100 }, { poll: 200 })).toBe(false);
		expect(shared({}, { persistent: false })).toBe(false);
		expect(shared({}, { ignorePermissionErrors: false })).toBe(false);
		expect(shared({ ignored: "a" }, { ignored: "b" })).toBe(false);
		expect(shared({ ignored: ["a"] }, { ignored: "a" })).toBe(false);
		expect(shared({ ignored: [/a/] }, { ignored: [/b/] })).toBe(false);
		expect(shared({ ignored: /a/ }, { ignored: /a/i })).toBe(false);
	});

	it("do not share them when ignored cannot be compared", () => {
		const ignored = () => false;
		expect(shared({ ignored }, { ignored })).toBe(false);
		// `test` of a global regexp depends on its `lastIndex`
		expect(shared({ ignored: /a/g }, { ignored: /a/g })).toBe(false);
		expect(shared({ ignored: [/a/y] }, { ignored: [/a/y] })).toBe(false);
		expect(shared({ ignored: [/a/g] }, { ignored: [/b/g] })).toBe(false);
		expect(shared({ ignored: [/a/g] }, { ignored: [] })).toBe(false);
		// not an item the types allow, which ignored still takes
		const items = /** @type {string[]} */ (/** @type {unknown} */ ([ignored]));
		expect(shared({ ignored: items }, { ignored: items })).toBe(false);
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
			expect(subWatcher).toBeDefined();
			// a tool that creates the options again on each rebuild
			const wp = new Watchpack({ aggregateTimeout: 50 });
			isReady = ready(wp);
			wp.watch({ directories: [dir], startTime: Date.now() });
			old.close();
			await isReady;
			expect(directoryWatchers.get(sub)).toBe(subWatcher);
			expect(/** @type {{ closed: boolean }} */ (subWatcher).closed).toBe(
				false,
			);
			const changed = new Promise((resolve) => {
				wp.once("change", resolve);
			});
			testHelper.tick(() => {
				testHelper.file(path.join("dir", "sub", "a"));
			});
			await expect(changed).resolves.toBe(path.join(sub, "a"));
			wp.close();
		});
	});
});
