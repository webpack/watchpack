"use strict";

const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const getWatcherManager = require("../lib/getWatcherManager");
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

	it("keeps the old form with a function that is iterable", () => {
		const directories = Object.assign(() => {}, {
			*[Symbol.iterator]() {
				yield abs("b");
			},
		});
		const wp = new Watchpack({});
		wp.watch([abs("a")], directories, 1);
		expect([...wp.fileWatchers.keys()]).toEqual([abs("a")]);
		expect([...wp.directoryWatchers.keys()]).toEqual([abs("b")]);
		expect(wp.startTime).toBe(1);
		wp.close();
	});

	it("reads a one-shot iterator of paths once", () => {
		testHelper.dir("dir");
		testHelper.file("file");
		const wp = new Watchpack({});
		wp.watch(new Set([abs("dir"), abs("file")]).values());
		expect([...wp.directoryWatchers.keys()]).toEqual([abs("dir")]);
		expect([...wp.fileWatchers.keys()]).toEqual([abs("file")]);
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
			expect([...changes].sort()).toEqual([...new Set(files)].sort());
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
			expect(before).toEqual([]);
			expect([...removals]).toEqual([forward("a")]);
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
			expect([...changes].sort()).toEqual(missing);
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
			expect([...changes]).toEqual([forward("a")]);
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
			expect([...changes]).toEqual([file]);
			expect([...removals]).toEqual([]);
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
			expect(entries.get(abs("a"))).toHaveProperty("timestamp");
			expect(entries.get(forward("a"))).toBe(entries.get(abs("a")));
			expect(entries.get(forward("dir"))).toEqual({});
			expect(entries.get(forward("later"))).toBeNull();
			expect(times[forward("a")]).toBeGreaterThan(0);
			expect(times[forward("a")]).toBe(times[abs("a")]);
			expect(times[forward("later")]).toBeNull();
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
			expect(before).toHaveProperty("timestamp");
			expect(files.get(forward("a"))).not.toBe(before);
			expect(files.get(forward("a"))).toBe(files.get(abs("a")));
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
			expect(before).toHaveProperty("timestamp");
			expect(files.get(abs("a"))).toEqual({});
			expect(files.get(forward("a"))).toBe(files.get(abs("a")));
		});

		it("passes errors of the parent directory to the watchers of a missing directory", async () => {
			const manager = getWatcherManager({});
			const directoryWatcher = manager.getDirectoryWatcher(forward("missing"));
			const watcher = directoryWatcher.watch(forward("missing"));
			await waitFor(() => directoryWatcher.parentWatcher !== null);
			const onError = jest
				.spyOn(directoryWatcher, "onError")
				.mockReturnValue(true);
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
			expect(ofParent).toBe(true);
			expect(ofSibling).toBe(false);
			expect(onError).toHaveBeenCalledTimes(1);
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
			expect(entries.get(forward("dir"))).toHaveProperty("safeTime");
			expect(files.get(forward("dir"))).toEqual({});
			expect(directories.get(forward("dir"))).toHaveProperty("safeTime");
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
			expect([...aggregated]).toContain(forward("later"));
		});
	});
});
