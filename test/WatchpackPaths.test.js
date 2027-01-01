"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
	spyOn,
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
		assert.deepStrictEqual([...wp.directoryWatchers.keys()], [abs("dir")]);
		assert.deepStrictEqual(
			[...wp.fileWatchers.keys()].sort(),
			[abs("file"), abs("later")].sort(),
		);
		await ready(wp);
		testHelper.file(path.join("dir", "a"));
		testHelper.file("file");
		testHelper.file("later");
		await waitFor(() => changes.length >= 3);
		wp.close();
		assert.ok(
			[path.join("dir", "a"), "file", "later"].every((item) =>
				changes.includes(item),
			),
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
		assert.deepStrictEqual(changes, [path.join("dir", "a")]);
		assert.notStrictEqual(wp.startTime, undefined);
	});

	it("keeps the old forms of watch()", () => {
		const wp = new Watchpack({});
		wp.watch([abs("a")], [abs("b")], 1);
		assert.deepStrictEqual([...wp.fileWatchers.keys()], [abs("a")]);
		assert.deepStrictEqual([...wp.directoryWatchers.keys()], [abs("b")]);
		assert.strictEqual(wp.startTime, 1);
		wp.watch({ files: [abs("c")], missing: [abs("d")] });
		assert.deepStrictEqual(
			[...wp.fileWatchers.keys()].sort(),
			[abs("c"), abs("d")].sort(),
		);
		assert.strictEqual(wp.directoryWatchers.size, 0);
		wp.close();
	});

	it("keeps the old form with a function that is iterable", () => {
		const directories = Object.assign(() => {}, {
			*[Symbol.iterator]() {
				yield abs("b");
			},
		});
		const wp = new Watchpack({});
		wp.watch([abs("a")], directories, 1);
		assert.deepStrictEqual([...wp.fileWatchers.keys()], [abs("a")]);
		assert.deepStrictEqual([...wp.directoryWatchers.keys()], [abs("b")]);
		assert.strictEqual(wp.startTime, 1);
		wp.close();
	});

	it("reads a one-shot iterator of paths once", () => {
		testHelper.dir("dir");
		testHelper.file("file");
		const wp = new Watchpack({});
		wp.watch(new Set([abs("dir"), abs("file")]).values());
		assert.deepStrictEqual([...wp.directoryWatchers.keys()], [abs("dir")]);
		assert.deepStrictEqual([...wp.fileWatchers.keys()], [abs("file")]);
		wp.close();
	});

	describe("with forward slashes", () => {
		// on Windows both separators name the same path, and the file system reports `\`
		/**
		 * @param {string} name name in the fixtures
		 * @returns {string} absolute path with forward slashes only
		 */
		const forward = (name) => abs(name).split(path.sep).join("/");
		/**
		 * @param {string} name name in the fixtures
		 * @returns {string} absolute path with a forward slash before the last segment
		 */
		const mixed = (name) => `${path.dirname(abs(name))}/${path.basename(name)}`;

		/**
		 * @param {InstanceType<typeof Watchpack>} wp watchpack
		 * @returns {{ changes: Set<string>, removals: Set<string> }} paths reported, as they were reported
		 */
		const record = (wp) => {
			/** @type {Set<string>} */
			const changes = new Set();
			/** @type {Set<string>} */
			const removals = new Set();
			wp.on("change", (file) => changes.add(file));
			wp.on("remove", (file) => removals.add(file));
			return { changes, removals };
		};

		it("reports a changed file under the path it was given as", async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "a"));
			testHelper.file(path.join("dir", "b"));
			await tick(1000);
			const files = [
				forward(path.join("dir", "a")),
				mixed(path.join("dir", "b")),
				abs(path.join("dir", "b")),
			];
			const wp = new Watchpack({ aggregateTimeout: 50 });
			const { changes } = record(wp);
			wp.watch({ files });
			await ready(wp);
			testHelper.file(path.join("dir", "a"));
			testHelper.file(path.join("dir", "b"));
			await waitFor(() => changes.size >= new Set(files).size);
			wp.close();
			assert.deepStrictEqual([...changes].sort(), [...new Set(files)].sort());
		});

		it("reports a removed file once it is removed", async () => {
			testHelper.file("a");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50 });
			const { removals } = record(wp);
			wp.watch({ files: [forward("a")] });
			await ready(wp);
			await tick(500);
			const before = [...removals];
			testHelper.unlink("a");
			await waitFor(() => removals.size > 0);
			wp.close();
			assert.deepStrictEqual(before, []);
			assert.deepStrictEqual([...removals], [forward("a")]);
		});

		it("reports a missing file and a missing directory that appear", async () => {
			const wp = new Watchpack({ aggregateTimeout: 50 });
			const { changes } = record(wp);
			const missing = [forward("later"), forward("later-dir")];
			wp.watch({ missing });
			await ready(wp);
			testHelper.file("later");
			testHelper.dir("later-dir");
			await waitFor(() => changes.size >= 2);
			wp.close();
			assert.deepStrictEqual([...changes].sort(), missing);
		});

		it("reports a changed file with followSymlinks", async () => {
			testHelper.file("a");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
			const { changes } = record(wp);
			wp.watch({ files: [forward("a")] });
			await ready(wp);
			testHelper.file("a");
			await waitFor(() => changes.size > 0);
			wp.close();
			assert.deepStrictEqual([...changes], [forward("a")]);
		});

		it("reports a file changed behind a symlink with followSymlinks", async () => {
			testHelper.dir("target");
			testHelper.file(path.join("target", "a"));
			// a junction needs no permission on Windows, elsewhere the type is ignored
			fs.symlinkSync(abs("target"), abs("link"), "junction");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50, followSymlinks: true });
			const { changes, removals } = record(wp);
			const file = forward(path.join("link", "a"));
			wp.watch({ files: [file] });
			await ready(wp);
			testHelper.file(path.join("target", "a"));
			await waitFor(() => changes.size > 0);
			wp.close();
			assert.deepStrictEqual([...changes], [file]);
			assert.deepStrictEqual([...removals], []);
		});

		it("gives the time info under the path it was given as", async () => {
			testHelper.dir("dir");
			testHelper.file("a");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50 });
			wp.watch({
				files: [forward("a"), forward("dir")],
				missing: [forward("later")],
			});
			await ready(wp);
			const entries = wp.getTimeInfoEntries();
			const times = wp.getTimes();
			wp.close();
			assert.notStrictEqual(
				/** @type {Record<string, unknown>} */ (entries.get(abs("a")))
					.timestamp,
				undefined,
			);
			assert.strictEqual(entries.get(forward("a")), entries.get(abs("a")));
			assert.deepStrictEqual(entries.get(forward("dir")), {});
			assert.strictEqual(entries.get(forward("later")), null);
			assert.ok(times[forward("a")] > 0);
			assert.strictEqual(times[forward("a")], times[abs("a")]);
			assert.strictEqual(times[forward("later")], null);
		});

		it("updates the time info in maps that are passed in again", async () => {
			testHelper.file("a");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50 });
			const { changes } = record(wp);
			wp.watch({ files: [forward("a")] });
			await ready(wp);
			/** @type {import("../lib").TimeInfoEntries} */
			const files = new Map();
			/** @type {import("../lib").TimeInfoEntries} */
			const directories = new Map();
			wp.collectTimeInfoEntries(files, directories);
			const before = files.get(forward("a"));
			testHelper.file("a");
			await waitFor(() => changes.size > 0);
			wp.collectTimeInfoEntries(files, directories);
			wp.close();
			assert.notStrictEqual(
				/** @type {Record<string, unknown>} */ (before).timestamp,
				undefined,
			);
			assert.notStrictEqual(files.get(forward("a")), before);
			assert.strictEqual(files.get(forward("a")), files.get(abs("a")));
		});

		it("updates the time info in maps that are passed in again when a file becomes a directory", async () => {
			testHelper.file("a");
			await tick(1000);
			const wp = new Watchpack({ aggregateTimeout: 50 });
			wp.watch({ files: [forward("a")] });
			await ready(wp);
			/** @type {import("../lib").TimeInfoEntries} */
			const files = new Map();
			/** @type {import("../lib").TimeInfoEntries} */
			const directories = new Map();
			wp.collectTimeInfoEntries(files, directories);
			const before = files.get(forward("a"));
			testHelper.remove("a");
			testHelper.dir("a");
			await waitFor(() => {
				/** @type {import("../lib").TimeInfoEntries} */
				const fresh = new Map();
				wp.collectTimeInfoEntries(fresh, new Map());
				const entry = fresh.get(abs("a"));
				// a directory has an existence-only entry
				return Boolean(entry) && Object.keys(entry || {}).length === 0;
			});
			wp.collectTimeInfoEntries(files, directories);
			wp.close();
			assert.notStrictEqual(
				/** @type {Record<string, unknown>} */ (before).timestamp,
				undefined,
			);
			assert.deepStrictEqual(files.get(abs("a")), {});
			assert.strictEqual(files.get(forward("a")), files.get(abs("a")));
		});

		it("passes errors of the parent directory to the watchers of a missing directory", async () => {
			const manager = getWatcherManager({});
			const directoryWatcher = manager.getDirectoryWatcher(forward("missing"));
			const watcher = directoryWatcher.watch(forward("missing"));
			await waitFor(() => directoryWatcher.parentWatcher !== null);
			const onError = spyOn(directoryWatcher, "onError").mockReturnValue(true);
			const { owner } =
				/** @type {{ owner: { onError: (err: unknown, seen: Set<unknown>, last: number) => boolean } }} */ (
					/** @type {unknown} */ (directoryWatcher.parentWatcher)
				);
			/**
			 * @param {string} errPath path of the error
			 * @returns {NodeJS.ErrnoException} the error
			 */
			const error = (errPath) =>
				Object.assign(new Error("EACCES"), { code: "EACCES", path: errPath });
			const ofParent = owner.onError(error(fixtures), new Set(), 0);
			const ofSibling = owner.onError(error(abs("other")), new Set(), 0);
			watcher.close();
			assert.strictEqual(ofParent, true);
			assert.strictEqual(ofSibling, false);
			assert.strictEqual(onError.mock.calls.length, 1);
		});

		it("keeps the time info of a directory another instance watches as a file", async () => {
			testHelper.dir("dir");
			await tick(1000);
			// equal options share the directory watchers
			const options = { aggregateTimeout: 50, depth: 0 };
			const wp = new Watchpack(options);
			const other = new Watchpack(options);
			wp.watch({ directories: [forward("dir"), fixtures] });
			other.watch({ files: [forward("dir")] });
			await Promise.all([ready(wp), ready(other)]);
			/** @type {import("../lib").TimeInfoEntries} */
			const files = new Map();
			/** @type {import("../lib").TimeInfoEntries} */
			const directories = new Map();
			wp.collectTimeInfoEntries(files, directories);
			const entries = wp.getTimeInfoEntries();
			wp.close();
			other.close();
			assert.notStrictEqual(
				/** @type {Record<string, unknown>} */ (entries.get(forward("dir")))
					.safeTime,
				undefined,
			);
			assert.deepStrictEqual(files.get(forward("dir")), {});
			assert.notStrictEqual(
				/** @type {Record<string, unknown>} */ (directories.get(forward("dir")))
					.safeTime,
				undefined,
			);
		});

		it("reports a directory that is created after it was watched", async () => {
			const wp = new Watchpack({ aggregateTimeout: 50 });
			/** @type {Set<string>} */
			const aggregated = new Set();
			wp.on("aggregated", (changes) => {
				for (const item of changes) aggregated.add(item);
			});
			wp.watch({ directories: [forward("later")] });
			await ready(wp);
			testHelper.dir("later");
			await tick(300);
			testHelper.file(path.join("later", "a"));
			await waitFor(() => aggregated.has(forward("later")));
			wp.close();
			assert.ok([...aggregated].includes(forward("later")));
		});
	});
});
