"use strict";

const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-paths");
	fs.symlinkSync(__dirname, probe, "dir");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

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
 * @param {number} ms delay
 * @returns {Promise<void>} resolves after the delay
 */
const tick = (ms) =>
	new Promise((resolve) => {
		testHelper.tick(ms, resolve);
	});

/**
 * Waits until the check passes, at most for the timeout
 * @param {() => boolean} check check
 * @param {number=} timeout timeout in ms
 * @returns {Promise<void>} resolves once the check passes or the time is up
 */
const waitFor = async (check, timeout = 10000) => {
	const end = Date.now() + timeout;
	while (!check() && Date.now() < end) await tick(20);
};

/**
 * @param {string} name name in the fixtures
 * @returns {string} absolute path
 */
const abs = (name) => path.join(fixtures, name);

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {string[]} files reported by "change", relative to the fixtures
 */
const recordChanges = (wp) => {
	/** @type {string[]} */
	const changes = [];
	wp.on("change", (file) => {
		changes.push(path.relative(fixtures, file));
	});
	return changes;
};

describe("Watchpack paths", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("watches files, directories and missing paths given as plain paths", async () => {
		testHelper.dir("dir");
		testHelper.file("file");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		wp.watch([abs("dir"), abs("file"), abs("later")]);
		expect([...wp.directoryWatchers.keys()]).toEqual([abs("dir")]);
		expect([...wp.fileWatchers.keys()].sort()).toEqual(
			[abs("file"), abs("later")].sort(),
		);
		await ready(wp);
		testHelper.file(path.join("dir", "a"));
		testHelper.file("file");
		testHelper.file("later");
		await waitFor(() => changes.length >= 3);
		wp.close();
		expect(changes).toEqual(
			expect.arrayContaining([path.join("dir", "a"), "file", "later"]),
		);
	});

	it("watches a single path given as a string, with a startTime", async () => {
		testHelper.dir("dir");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		wp.watch(abs("dir"), { startTime: Date.now() });
		await ready(wp);
		testHelper.file(path.join("dir", "a"));
		await waitFor(() => changes.length > 0);
		wp.close();
		expect(changes).toEqual([path.join("dir", "a")]);
		expect(wp.startTime).toBeDefined();
	});

	it("watches a missing path as a directory once it appears as one", async () => {
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		wp.watch([abs("later")]);
		await ready(wp);
		testHelper.dir("later");
		await waitFor(() => wp.directoryWatchers.has(abs("later")));
		expect(wp.fileWatchers.has(abs("later"))).toBe(false);
		testHelper.file(path.join("later", "a"));
		await waitFor(() => changes.includes(path.join("later", "a")));
		wp.close();
		expect(changes).toContain(path.join("later", "a"));
	});

	it("adds paths and keeps the watched ones, without a ready event", async () => {
		testHelper.dir("one");
		testHelper.dir("two");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		let readyCount = 0;
		wp.on("ready", () => readyCount++);
		wp.watch({ directories: [abs("one")] });
		await waitFor(() => readyCount > 0);
		wp.add(abs("two"));
		expect([...wp.directoryWatchers.keys()].sort()).toEqual(
			[abs("one"), abs("two")].sort(),
		);
		await tick(500);
		testHelper.file(path.join("one", "a"));
		testHelper.file(path.join("two", "b"));
		await waitFor(() => changes.length >= 2);
		wp.close();
		expect(changes).toEqual(
			expect.arrayContaining([path.join("one", "a"), path.join("two", "b")]),
		);
		expect(readyCount).toBe(1);
	});

	it("unwatches paths and keeps the others", async () => {
		testHelper.dir("one");
		testHelper.dir("two");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		wp.watch([abs("one"), abs("two")]);
		await ready(wp);
		wp.unwatch([abs("one")]);
		expect([...wp.directoryWatchers.keys()]).toEqual([abs("two")]);
		testHelper.file(path.join("one", "a"));
		testHelper.file(path.join("two", "b"));
		await waitFor(() => changes.includes(path.join("two", "b")));
		await tick(300);
		wp.close();
		expect(changes).toEqual([path.join("two", "b")]);
	});

	it("keeps the paths of a one-shot iterator for add()", () => {
		const wp = new Watchpack({});
		/**
		 * @returns {Generator<string>} files
		 */
		function* files() {
			yield abs("a");
		}
		wp.watch({ files: files() });
		wp.add(abs("b"));
		expect([...wp.fileWatchers.keys()].sort()).toEqual(
			[abs("a"), abs("b")].sort(),
		);
		wp.close();
	});

	it("watches a missing path as a directory once it appears while paused", async () => {
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		wp.watch([abs("later")]);
		await ready(wp);
		wp.pause();
		testHelper.dir("later");
		await waitFor(() => wp.directoryWatchers.has(abs("later")));
		expect(wp.directoryWatchers.has(abs("later"))).toBe(true);
		wp.getAggregated();
		testHelper.file(path.join("later", "a"));
		await waitFor(() => wp.aggregatedChanges.size > 0);
		const { changes } = wp.getAggregated();
		wp.close();
		expect([...changes]).toEqual([abs("later")]);
	});

	it("waits for a path that becomes a directory during the scan before ready", async () => {
		testHelper.dir("p");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		wp.watch([abs(path.join("p", "later"))]);
		// before the scan of "p" runs
		testHelper.dir(path.join("p", "later"));
		testHelper.file(path.join("p", "later", "a"));
		await ready(wp);
		const entries = wp.getTimeInfoEntries();
		wp.close();
		expect(wp.directoryWatchers.size).toBe(0);
		expect(entries.get(abs(path.join("p", "later", "a")))).toBeTruthy();
	});

	it("reports the files of a missing path that appears as a full directory", async () => {
		testHelper.dir("outside");
		testHelper.file(path.join("outside", "a"));
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		wp.watch([abs("later")]);
		await ready(wp);
		testHelper.rename("outside", "later");
		await waitFor(() => changes.includes(path.join("later", "a")));
		wp.close();
		expect(changes).toContain(path.join("later", "a"));
	});

	it("keeps the old forms of watch()", () => {
		const wp = new Watchpack({});
		wp.watch([abs("a")], [abs("b")], 1);
		expect([...wp.fileWatchers.keys()]).toEqual([abs("a")]);
		expect([...wp.directoryWatchers.keys()]).toEqual([abs("b")]);
		expect(wp.startTime).toBe(1);
		wp.watch({ files: [abs("c")], missing: [abs("d")] });
		expect([...wp.fileWatchers.keys()].sort()).toEqual(
			[abs("c"), abs("d")].sort(),
		);
		expect(wp.directoryWatchers.size).toBe(0);
		wp.close();
	});

	if (symlinksSupported) {
		it("leaves no watcher open when close() finishes the ready check", async () => {
			testHelper.dir("one");
			testHelper.dir("sub");
			testHelper.file("outside");
			await tick(1000);
			// "sub" is scanned already, the ready check waits for "one" only
			const other = new Watchpack({});
			other.watch([abs("sub")]);
			await ready(other);
			const wp = new Watchpack({ followSymlinks: true });
			/** @type {{ watcher: { closed: boolean } }[]} */
			const created = [];
			const originalSet = wp.fileWatchers.set;
			wp.fileWatchers.set = function set(key, value) {
				created.push(value);
				return originalSet.call(this, key, value);
			};
			wp.watch([abs("one"), abs(path.join("sub", "later"))]);
			// the ready check is waiting for the scans
			await new Promise((resolve) => {
				process.nextTick(resolve);
			});
			// closing "one" ends the ready check, which finds "later" changed
			testHelper.symlinkFile(path.join("sub", "later"), abs("outside"));
			wp.close();
			other.close();
			for (const watcher of created) {
				expect(watcher.watcher.closed).toBe(true);
			}
		});
	}

	it("forgets the watched paths on close", () => {
		testHelper.dir("one");
		const wp = new Watchpack({});
		wp.watch([abs("one")]);
		wp.close();
		wp.add(abs("two"));
		expect([...wp.directoryWatchers.keys()]).toEqual([]);
		expect([...wp.fileWatchers.keys()]).toEqual([abs("two")]);
		wp.close();
	});
});
