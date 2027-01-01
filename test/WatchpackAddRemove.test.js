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

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {{ files: string[], directories: string[], missing: string[] }} the watched paths, sorted, relative to the fixtures
 */
const watched = (wp) => {
	const { files, directories, missing } = wp.getWatched();
	/**
	 * @param {string[]} paths paths
	 * @returns {string[]} sorted relative paths
	 */
	const rel = (paths) =>
		paths.map((item) => path.relative(fixtures, item)).sort();
	return {
		files: rel(files),
		directories: rel(directories),
		missing: rel(missing),
	};
};

describe("Watchpack add, remove and getWatched", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("getWatched returns what watch() watches, which watch() takes back unchanged", async () => {
		testHelper.dir("dir");
		testHelper.file("a");
		const wp = new Watchpack({ aggregateTimeout: 50, ignored: "**/ignored" });
		const isReady = ready(wp);
		wp.watch({
			files: [abs("a")],
			directories: [abs("dir")],
			missing: [abs("later"), abs("ignored")],
		});
		await isReady;
		assert.deepStrictEqual(watched(wp), {
			files: ["a"],
			directories: ["dir"],
			missing: ["later"],
		});
		const fileWatcher = wp.fileWatchers.get(abs("a"));
		const directoryWatcher = wp.directoryWatchers.get(abs("dir"));
		wp.watch(wp.getWatched());
		assert.strictEqual(wp.fileWatchers.get(abs("a")), fileWatcher);
		assert.strictEqual(wp.directoryWatchers.get(abs("dir")), directoryWatcher);
		assert.deepStrictEqual(watched(wp), {
			files: ["a"],
			directories: ["dir"],
			missing: ["later"],
		});
		wp.close();
	});

	it("add watches more paths and keeps the others", async () => {
		testHelper.dir("dir");
		testHelper.file("a");
		testHelper.file("b");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		let isReady = ready(wp);
		wp.watch({ files: [abs("a")] });
		await isReady;
		const fileWatcher = wp.fileWatchers.get(abs("a"));
		isReady = ready(wp);
		// each plain path is watched as what it is
		assert.strictEqual(wp.add([abs("b"), abs("dir"), abs("later")]), wp);
		await isReady;
		assert.strictEqual(wp.fileWatchers.get(abs("a")), fileWatcher);
		assert.deepStrictEqual(watched(wp), {
			files: ["a", "b"],
			directories: ["dir"],
			missing: ["later"],
		});
		testHelper.file("b");
		testHelper.file(path.join("dir", "c"));
		testHelper.file("later");
		testHelper.file("a");
		await waitFor(() => changes.length >= 4);
		assert.deepStrictEqual(
			[...new Set(changes)].sort(),
			["a", "b", path.join("dir", "c"), "later"].sort(),
		);
		wp.close();
	});

	it("add leaves a path watched already as it is", async () => {
		testHelper.file("a");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")] });
		await isReady;
		const fileWatcher = wp.fileWatchers.get(abs("a"));
		wp.add({ files: [abs("a")] });
		assert.strictEqual(wp.fileWatchers.get(abs("a")), fileWatcher);
		assert.deepStrictEqual(
			/** @type {NonNullable<typeof fileWatcher>} */ (fileWatcher).files,
			[abs("a")],
		);
		wp.close();
	});

	it("add reports changes since the start time of the last watch()", async () => {
		testHelper.file("a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime: Date.now() });
		await isReady;
		// changed after that start time, before it was added
		testHelper.file("b");
		await tick(1000);
		wp.add({ files: [abs("b")] });
		await waitFor(() => changes.includes("b"));
		assert.deepStrictEqual(changes, ["b"]);
		wp.close();
	});

	it("add takes a start time of its own", async () => {
		testHelper.file("a");
		testHelper.file("b");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		let isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime: Date.now() });
		await isReady;
		isReady = ready(wp);
		wp.add(abs("b"), { startTime: 0 });
		await isReady;
		await waitFor(() => changes.includes("b"));
		assert.deepStrictEqual(changes, ["b"]);
		wp.close();
	});

	it("add before watch() watches the paths", async () => {
		testHelper.file("a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		const isReady = ready(wp);
		wp.add(abs("a"));
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		assert.ok(changes.includes("a"));
		wp.close();
	});

	it("add moves a missing path to the files once given as a file", async () => {
		testHelper.file("a");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const isReady = ready(wp);
		wp.watch({ missing: [abs("a")] });
		await isReady;
		assert.deepStrictEqual(watched(wp).missing, ["a"]);
		wp.add({ files: [abs("a")] });
		assert.deepStrictEqual(watched(wp), {
			files: ["a"],
			directories: [],
			missing: [],
		});
		wp.add({ missing: [abs("a")] });
		assert.deepStrictEqual(watched(wp), {
			files: [],
			directories: [],
			missing: ["a"],
		});
		wp.close();
	});

	it("remove stops watching some paths and keeps the others", async () => {
		testHelper.dir("dir");
		testHelper.file("a");
		testHelper.file("b");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const changes = recordChanges(wp);
		const isReady = ready(wp);
		wp.watch({
			files: [abs("a"), abs("b")],
			directories: [abs("dir")],
			missing: [abs("later")],
		});
		await isReady;
		const fileWatcher = wp.fileWatchers.get(abs("a"));
		// whatever they are watched as, and a path not watched is left alone
		assert.strictEqual(wp.remove([abs("b"), abs("dir"), abs("other")]), wp);
		wp.remove({ missing: [abs("later")] });
		assert.deepStrictEqual(watched(wp), {
			files: ["a"],
			directories: [],
			missing: [],
		});
		assert.strictEqual(wp.fileWatchers.get(abs("a")), fileWatcher);
		testHelper.file("b");
		testHelper.file(path.join("dir", "c"));
		testHelper.file("later");
		await tick(500);
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		await tick(500);
		assert.deepStrictEqual(changes, ["a"]);
		wp.close();
	});

	it("remove takes a path out, whatever it is watched as", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const isReady = ready(wp);
		wp.watch({ directories: [abs("dir")], files: [abs("dir")] });
		await isReady;
		wp.remove({ files: [abs("dir")] });
		assert.deepStrictEqual(watched(wp).directories, []);
		wp.add({ directories: [abs("dir")] });
		assert.deepStrictEqual(watched(wp).directories, ["dir"]);
		wp.close();
	});

	it("add reads a generator of files once", async () => {
		testHelper.file("a");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const isReady = ready(wp);
		wp.watch({ missing: [abs("a")] });
		await isReady;
		/**
		 * @returns {Generator<string>} the files
		 */
		function* files() {
			yield abs("a");
		}
		wp.add({ files: files() });
		assert.deepStrictEqual(watched(wp), {
			files: ["a"],
			directories: [],
			missing: [],
		});
		wp.close();
	});

	it("getWatched keeps a path given as a file and as a directory", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50 });
		const isReady = ready(wp);
		wp.watch({ files: [abs("dir")], directories: [abs("dir")] });
		await isReady;
		assert.deepStrictEqual(watched(wp), {
			files: ["dir"],
			directories: ["dir"],
			missing: [],
		});
		const fileWatcher = wp.fileWatchers.get(abs("dir"));
		wp.watch(wp.getWatched());
		assert.strictEqual(wp.fileWatchers.get(abs("dir")), fileWatcher);
		wp.close();
	});

	it("getWatched leaves out the followed symlink of a directory", async () => {
		testHelper.dir("dir");
		testHelper.symlinkDir("link", "dir");
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const isReady = ready(wp);
		wp.watch({ directories: [abs("link")] });
		await isReady;
		assert.deepStrictEqual(watched(wp), {
			files: [],
			directories: ["link"],
			missing: [],
		});
		wp.close();
	});

	it("getWatched keeps a path two directory watchers report after its symlink is retargeted", async () => {
		testHelper.dir("a");
		testHelper.dir("b");
		testHelper.symlinkDir("link", "a");
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const isReady = ready(wp);
		wp.watch({ files: [abs("link")], directories: [abs("link")] });
		await isReady;
		testHelper.remove("link");
		testHelper.symlinkDir("link", "b");
		// the watchers of the old target stay: add() keeps what is watched
		wp.add({ directories: [abs("link")] });
		assert.strictEqual(wp.directoryWatchers.has(abs("a")), true);
		assert.strictEqual(wp.directoryWatchers.has(abs("b")), true);
		assert.deepStrictEqual(watched(wp), {
			files: ["link"],
			directories: ["link"],
			missing: [],
		});
		wp.close();
	});

	it("add reports a change since the start time to a symlink added to a watched file", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("link", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime });
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("link")], startTime });
		await waitFor(() => changes.includes("link"));
		await tick(500);
		// not again for the path that reported it already
		assert.deepStrictEqual(changes, ["link"]);
		wp.close();
	});

	it("add with start time 0 reports a file added to a watcher that is kept", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("link", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const isReady = ready(wp);
		// watches "a" too, for the link
		wp.watch({ files: [abs("link")], startTime: 0 });
		await isReady;
		await waitFor(() => changes.includes("link"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("a")], startTime: 0 });
		await waitFor(() => changes.includes("a"));
		await tick(500);
		assert.deepStrictEqual(changes, ["a"]);
		wp.close();
	});

	it("remove cancels the catch-up add queued for a path", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("link", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime });
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("link")], startTime });
		wp.remove(abs("link"));
		// added again, with a start time after the change
		wp.add({ files: [abs("link")], startTime: Date.now() + 10000 });
		await tick(1000);
		assert.deepStrictEqual(changes, []);
		wp.close();
	});

	it("remove from a listener stops the catch-up add is reporting", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "f"));
		testHelper.file(path.join("dir", "g"));
		testHelper.symlinkDir("link", "dir");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const isReady = ready(wp);
		// watches "dir" too, for the link
		wp.watch({ directories: [abs("link")], startTime: 0 });
		await isReady;
		await tick(500);
		/** @type {string[]} */
		const changes = [];
		wp.on("change", (file) => {
			changes.push(path.relative(fixtures, file));
			wp.remove(abs("dir"));
		});
		wp.add({ directories: [abs("dir")], startTime: 0 });
		await tick(1000);
		assert.strictEqual(changes.length, 1);
		wp.close();
	});

	it("watch() keeps the catch-up add queued for a path it still watches", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("link", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime });
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("link")], startTime });
		wp.watch({ ...wp.getWatched(), startTime });
		await waitFor(() => changes.includes("link"));
		assert.deepStrictEqual(changes, ["link"]);
		wp.close();
	});

	it("watch() with a start time builds the catch-up add queued with start time 0", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "f"));
		testHelper.symlinkDir("link", "dir");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ directories: [abs("link")], startTime });
		await isReady;
		// changed after the start time, with an older mtime
		testHelper.file(path.join("dir", "f"));
		testHelper.mtime(path.join("dir", "f"), startTime - 100000);
		await waitFor(() => changes.length > 0);
		await tick(500);
		changes.length = 0;
		wp.add({ directories: [abs("dir")], startTime: 0 });
		wp.watch({ ...wp.getWatched(), startTime });
		await waitFor(() => changes.includes("dir"));
		assert.ok(changes.includes("dir"));
		wp.close();
	});

	it("watch() drops the catch-up add queued for a path it stops watching", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("link", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime });
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("a"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("link")], startTime });
		wp.watch({ files: [abs("a")], startTime });
		// added again, with a start time after the change
		wp.add({ files: [abs("link")], startTime: Date.now() + 10000 });
		await tick(1000);
		assert.deepStrictEqual(changes, []);
		wp.close();
	});

	it("remove from a listener stops the catch-up of another path added with it", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("b", "a");
		testHelper.symlinkFile("c", "a");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const startTime = Date.now();
		const isReady = ready(wp);
		wp.watch({ files: [abs("a")], startTime });
		await isReady;
		testHelper.file("a");
		await tick(1000);
		/** @type {string[]} */
		const changes = [];
		wp.on("change", (file) => {
			const name = path.relative(fixtures, file);
			changes.push(name);
			if (name !== "a") wp.remove([abs("b"), abs("c")]);
		});
		wp.add({ files: [abs("b"), abs("c")], startTime });
		await tick(1000);
		assert.strictEqual(changes.filter((name) => name !== "a").length, 1);
		wp.close();
	});

	it("add reports a change to each watcher a path is added to", async () => {
		testHelper.file("a");
		testHelper.symlinkFile("b", "a");
		testHelper.symlinkFile("c", "b");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const changes = recordChanges(wp);
		const startTime = Date.now();
		const isReady = ready(wp);
		// watches "a" and "b" too, for the links
		wp.watch({ files: [abs("c")], startTime });
		await isReady;
		testHelper.file("a");
		await waitFor(() => changes.includes("c"));
		await tick(500);
		changes.length = 0;
		wp.add({ files: [abs("b")], startTime });
		await waitFor(() => changes.includes("b"));
		assert.deepStrictEqual(changes, ["b"]);
		wp.close();
	});

	it("watch() from a listener stops the catch-up add is reporting", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "f"));
		testHelper.file(path.join("dir", "g"));
		testHelper.symlinkDir("link", "dir");
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
		const isReady = ready(wp);
		// watches "dir" too, for the link
		wp.watch({ directories: [abs("link")], startTime: 0 });
		await isReady;
		await tick(500);
		/** @type {string[]} */
		const changes = [];
		wp.on("change", (file) => {
			changes.push(path.relative(fixtures, file));
			// a start time after everything known
			if (changes.length === 1) {
				wp.watch({ ...wp.getWatched(), startTime: Date.now() + 10000 });
			}
		});
		wp.add({ directories: [abs("dir")], startTime: 0 });
		await tick(1000);
		assert.strictEqual(changes.length, 1);
		wp.close();
	});

	it("takes and returns paths relative to cwd", async () => {
		testHelper.dir("dir");
		testHelper.file("a");
		const wp = new Watchpack({ aggregateTimeout: 50, cwd: fixtures });
		const isReady = ready(wp);
		wp.watch(["a"]);
		wp.add(["dir", "later"]);
		await isReady;
		assert.deepStrictEqual(wp.getWatched(), {
			files: ["a"],
			directories: ["dir"],
			missing: ["later"],
		});
		wp.remove("dir");
		assert.deepStrictEqual(wp.getWatched().directories, []);
		wp.close();
	});
});
