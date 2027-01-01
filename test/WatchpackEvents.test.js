"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const gracefulFs = require("graceful-fs");
const Watchpack = require("../lib");
const DirectoryWatcher = require("../lib/DirectoryWatcher");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

/** @typedef {import("../lib/DirectoryWatcher").ChangeKind} ChangeKind */

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-events");
	fs.symlinkSync(__dirname, probe, "dir");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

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
 * Waits until the check passes, at most for the timeout: an observed event,
 * not a guessed delay, ends the wait
 * @param {() => boolean} check check
 * @param {number=} timeout timeout in ms
 * @returns {Promise<void>} resolves once the check passes or the time is up
 */
const waitFor = async (check, timeout = 10000) => {
	const end = Date.now() + timeout;
	while (!check() && Date.now() < end) await tick(20);
};

describe("Watchpack events", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("passes the change kind for files and directories in a directory", async () => {
		testHelper.dir("dir");
		await tick(200);
		const wp = new Watchpack({ aggregateTimeout: 100 });
		/** @type {[ChangeKind, string, number | null][]} */
		const events = [];
		wp.on("change", (file, mtime, _explanation, kind) => {
			events.push([kind, path.relative(fixtures, file), mtime]);
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await ready(wp);
		/**
		 * @param {ChangeKind} kind kind
		 * @param {string} file file
		 * @returns {[ChangeKind, string, number | null] | undefined} first matching event
		 */
		const find = (kind, file) =>
			events.find((event) => event[0] === kind && event[1] === file);
		/** @type {[() => void, ChangeKind, string][]} */
		const steps = [
			[() => testHelper.file(path.join("dir", "a")), "add", "a"],
			[() => testHelper.file(path.join("dir", "a")), "change", "a"],
			[() => testHelper.dir(path.join("dir", "sub")), "add-dir", "sub"],
			[() => testHelper.remove(path.join("dir", "a")), "unlink", "a"],
			[() => testHelper.remove(path.join("dir", "sub")), "unlink-dir", "sub"],
		];
		for (const [step, kind, name] of steps) {
			// a change in the same tick as the add could be reported as one
			await tick(100);
			step();
			await waitFor(() => find(kind, path.join("dir", name)) !== undefined);
		}
		wp.close();
		assert.notStrictEqual(find("add", path.join("dir", "a")), undefined);
		assert.notStrictEqual(find("change", path.join("dir", "a")), undefined);
		assert.notStrictEqual(find("add-dir", path.join("dir", "sub")), undefined);
		assert.deepStrictEqual(find("unlink", path.join("dir", "a")), [
			"unlink",
			path.join("dir", "a"),
			null,
		]);
		assert.deepStrictEqual(find("unlink-dir", path.join("dir", "sub")), [
			"unlink-dir",
			path.join("dir", "sub"),
			null,
		]);
	});

	it("reports the content of a directory that appears, at any depth", async () => {
		testHelper.dir("dir");
		await tick(200);
		const wp = new Watchpack({ aggregateTimeout: 100 });
		/** @type {string[]} */
		const events = [];
		wp.on("change", (file, _mtime, _explanation, kind) => {
			events.push(`${kind} ${path.relative(fixtures, file)}`);
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await ready(wp);
		// created before watchpack can watch the new directories
		testHelper.dir(path.join("dir", "a"));
		testHelper.file(path.join("dir", "a", "file"));
		testHelper.dir(path.join("dir", "a", "b"));
		testHelper.file(path.join("dir", "a", "b", "deep"));
		const expected = [
			`add-dir ${path.join("dir", "a")}`,
			`add ${path.join("dir", "a", "file")}`,
			`add-dir ${path.join("dir", "a", "b")}`,
			`add ${path.join("dir", "a", "b", "deep")}`,
		];
		await waitFor(() => expected.every((event) => events.includes(event)));
		wp.close();
		assert.ok(expected.every((item) => events.includes(item)));
	});

	it("reports the old files of a directory moved in, despite startTime", async () => {
		testHelper.dir("dir");
		testHelper.dir("outside");
		testHelper.file(path.join("outside", "old"));
		await tick(1000);
		const wp = new Watchpack({ aggregateTimeout: 100 });
		/** @type {string[]} */
		const events = [];
		wp.on("change", (file, _mtime, _explanation, kind) => {
			events.push(`${kind} ${path.relative(fixtures, file)}`);
		});
		wp.watch({
			directories: [path.join(fixtures, "dir")],
			startTime: Date.now(),
		});
		await ready(wp);
		testHelper.rename("outside", path.join("dir", "moved"));
		const expected = [
			`add-dir ${path.join("dir", "moved")}`,
			`add ${path.join("dir", "moved", "old")}`,
		];
		await waitFor(() => expected.every((event) => events.includes(event)));
		wp.close();
		assert.ok(expected.every((item) => events.includes(item)));
	});

	it("reports the content of a new directory that another watcher scanned first", async () => {
		testHelper.dir("p");
		testHelper.dir("outside");
		testHelper.file(path.join("outside", "old"));
		testHelper.dir(path.join("outside", "sub"));
		testHelper.file(path.join("outside", "sub", "deep"));
		await tick(1000);
		// the same options: both share one watcher per directory
		const options = { poll: 1000, aggregateTimeout: 50 };
		const parent = new Watchpack(options);
		/** @type {string[]} */
		const events = [];
		parent.on("change", (file, _mtime, _explanation, kind) => {
			events.push(`${kind} ${path.relative(fixtures, file)}`);
		});
		parent.watch({ directories: [path.join(fixtures, "p")] });
		await ready(parent);
		testHelper.rename("outside", path.join("p", "new"));
		// scans p/new before the next poll of p finds it
		const other = new Watchpack(options);
		other.watch({ directories: [path.join(fixtures, "p", "new")] });
		await ready(other);
		const expected = [
			`add-dir ${path.join("p", "new")}`,
			`add ${path.join("p", "new", "old")}`,
			`add-dir ${path.join("p", "new", "sub")}`,
			`add ${path.join("p", "new", "sub", "deep")}`,
		];
		await waitFor(() => expected.every((event) => events.includes(event)));
		parent.close();
		other.close();
		assert.ok(expected.every((item) => events.includes(item)));
	});

	it("replays no nested directory that is gone but not yet rescanned", async () => {
		testHelper.dir("d");
		testHelper.file(path.join("d", "old"));
		testHelper.dir(path.join("d", "sub"));
		await tick(1000);
		const options = { poll: 1000, aggregateTimeout: 50 };
		const wp = new Watchpack(options);
		wp.watch({ directories: [path.join(fixtures, "d")] });
		await ready(wp);
		const { directoryWatchers } = wp.watcherManager;
		const dir = directoryWatchers.get(path.join(fixtures, "d"));
		const sub = directoryWatchers.get(path.join(fixtures, "d", "sub"));
		if (!dir || !sub) throw new Error("watchers not found");
		// the watcher of sub sees its removal before the next scan of d
		fs.rmdirSync(path.join(fixtures, "d", "sub"));
		sub.onDirectoryRemoved("test");
		/** @type {Map<string, import("../lib/DirectoryWatcher").Entry>} */
		const files = new Map();
		/** @type {string[]} */
		const directories = [];
		dir.collectScanned(files, directories);
		wp.close();
		assert.deepStrictEqual(
			[...files.keys()],
			[path.join(fixtures, "d", "old")],
		);
		assert.deepStrictEqual(directories, []);
	});

	it("passes the change kind for a watched file", async () => {
		const wp = new Watchpack({ aggregateTimeout: 100 });
		/** @type {ChangeKind[]} */
		const kinds = [];
		wp.on("change", (_file, _mtime, _explanation, kind) => {
			kinds.push(kind);
		});
		wp.watch({ missing: [path.join(fixtures, "a")] });
		await ready(wp);
		testHelper.file("a");
		await waitFor(() => kinds.includes("add"));
		await tick(100);
		testHelper.file("a");
		await waitFor(() => kinds.includes("change"));
		wp.close();
		assert.strictEqual(kinds[0], "add");
		assert.ok(kinds.includes("change"));
	});

	it("emits ready after the initial scan, with the time info complete", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "sub", "deep"));
		testHelper.file("a");
		await tick(200);
		const wp = new Watchpack({});
		let readyCount = 0;
		wp.on("ready", () => {
			readyCount++;
		});
		wp.watch({
			files: [path.join(fixtures, "a")],
			directories: [path.join(fixtures, "dir")],
		});
		// a listener added after `watch()` still hears it
		await ready(wp);
		const entries = wp.getTimeInfoEntries();
		assert.ok(entries.get(path.join(fixtures, "a")));
		assert.ok(entries.get(path.join(fixtures, "dir", "sub", "deep")));
		await tick(100);
		assert.strictEqual(readyCount, 1);
		wp.close();
	});

	it("emits ready once per watch() call, only for the latest", async () => {
		testHelper.dir("dir");
		await tick(200);
		const wp = new Watchpack({});
		let readyCount = 0;
		wp.on("ready", () => {
			readyCount++;
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await tick(300);
		assert.strictEqual(readyCount, 1);
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await tick(300);
		assert.strictEqual(readyCount, 2);
		wp.close();
	});

	it("emits no ready for a watch() replaced from a listener during the scan", async () => {
		testHelper.dir("a");
		testHelper.file(path.join("a", "file"));
		testHelper.dir("b");
		testHelper.file(path.join("b", "file"));
		await tick(1000);
		const wp = new Watchpack({});
		/** @type {boolean[]} */
		const complete = [];
		wp.on("ready", () => {
			complete.push(
				Boolean(wp.getTimeInfoEntries().get(path.join(fixtures, "b", "file"))),
			);
		});
		let replaced = false;
		wp.on("change", () => {
			if (replaced) return;
			replaced = true;
			// closes the watcher of "a", whose scan was waited for
			wp.watch({ directories: [path.join(fixtures, "b")] });
		});
		// a past startTime reports the files during the initial scan
		wp.watch({ directories: [path.join(fixtures, "a")], startTime: 1 });
		await waitFor(() => complete.length > 0);
		await tick(300);
		wp.close();
		assert.strictEqual(replaced, true);
		assert.deepStrictEqual(complete, [true]);
	});

	it("emits ready once for a watch() repeated from a listener during the scan", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "file"));
		await tick(1000);
		const wp = new Watchpack({});
		let readyCount = 0;
		wp.on("ready", () => {
			readyCount++;
		});
		let repeated = false;
		wp.on("change", () => {
			if (repeated) return;
			repeated = true;
			wp.watch({ directories: [path.join(fixtures, "dir")], startTime: 1 });
		});
		wp.watch({ directories: [path.join(fixtures, "dir")], startTime: 1 });
		await waitFor(() => readyCount > 0);
		await tick(300);
		wp.close();
		assert.strictEqual(repeated, true);
		assert.strictEqual(readyCount, 1);
	});

	it("waits for a nested directory that appears while another is scanned", async () => {
		testHelper.dir("p");
		testHelper.dir(path.join("p", "one"));
		testHelper.file(path.join("p", "one", "a"));
		await tick(200);
		const dir = path.join(fixtures, "p");
		const one = path.join(dir, "one");
		const two = path.join(dir, "two");
		const { readdir } = gracefulFs;
		/** @type {Map<string, () => void>} */
		const held = new Map();
		const readdirSpy = spyOn(gracefulFs, "readdir").mockImplementation(
			/** @type {typeof gracefulFs.readdir} */ (
				/** @type {unknown} */ (
					/**
					 * @param {string} item directory
					 * @param {(err: NodeJS.ErrnoException | null, items: string[]) => void} callback callback
					 */
					(item, callback) => {
						if ((item === one || item === two) && !held.has(item)) {
							// the first scans of the nested directories wait for the test
							held.set(item, () => readdir(item, callback));
						} else {
							readdir(item, callback);
						}
					}
				)
			),
		);
		try {
			const wp = new Watchpack({});
			let readyCount = 0;
			wp.on("ready", () => readyCount++);
			wp.watch({ directories: [dir] });
			await waitFor(() => held.has(one));
			await tick(100);
			testHelper.dir(path.join("p", "two"));
			testHelper.file(path.join("p", "two", "b"));
			// the scan of the new directory is under way
			await waitFor(() => held.has(two));
			/** @type {() => void} */ (held.get(one))();
			await tick(200);
			assert.strictEqual(readyCount, 0);
			/** @type {() => void} */ (held.get(two))();
			await waitFor(() => readyCount > 0);
			assert.strictEqual(readyCount, 1);
			assert.ok(wp.getTimeInfoEntries().get(path.join(two, "b")));
			wp.close();
		} finally {
			readdirSpy.mockRestore();
		}
	});

	it("reports a file removed between readdir and lstat on the initial scan", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ poll: true });
		/** @type {string[]} */
		const removed = [];
		wp.on("remove", (target) => removed.push(target));
		const { lstatSync } = gracefulFs;
		const spy = spyOn(gracefulFs, "lstatSync").mockImplementation(
			(target, ...args) => {
				if (target === file) fs.unlinkSync(file);
				return lstatSync(target, ...args);
			},
		);
		try {
			wp.watch({ files: [file], startTime: Date.now() });
			await ready(wp);
			assert.deepStrictEqual(removed, [file]);
		} finally {
			spy.mockRestore();
			wp.close();
		}
	});

	it("emits ready for missing paths", async () => {
		const wp = new Watchpack({});
		wp.watch({
			missing: [path.join(fixtures, "nope")],
			directories: [path.join(fixtures, "missing-dir")],
		});
		await ready(wp);
		assert.strictEqual(
			wp.getTimeInfoEntries().get(path.join(fixtures, "nope")),
			null,
		);
		wp.close();
	});

	it.each(["file", "directory"])(
		"does not report a %s recreated before the initial scan finishes as missing",
		async (kind) => {
			testHelper.file("a");
			const file = path.join(fixtures, "a");
			const wp = new Watchpack({ poll: true });
			/** @type {string[]} */
			const removed = [];
			/** @type {string[]} */
			const changed = [];
			wp.on("remove", (target) => removed.push(target));
			wp.on("change", (target) => changed.push(target));
			const { lstatSync } = gracefulFs;
			const statSpy = spyOn(gracefulFs, "lstatSync").mockImplementation(
				(target, ...args) => {
					if (target === file) fs.unlinkSync(file);
					return lstatSync(target, ...args);
				},
			);
			const { setMissing } = DirectoryWatcher.prototype;
			const missingSpy = spyOn(
				DirectoryWatcher.prototype,
				"setMissing",
			).mockImplementation(
				/**
				 * @param {string} target target path
				 * @param {boolean} initial initial scan
				 * @param {import("../lib").EventType} type event type
				 * @this {DirectoryWatcher}
				 */ function missingDuringScan(target, initial, type) {
					setMissing.call(this, target, initial, type);
					if (target !== file || !initial) return;
					// An event can cache the recreated path while other entries
					// in the initial scan are still waiting for their stats.
					if (kind === "directory") fs.mkdirSync(file);
					else testHelper.file("a");
					this.applyStats(
						file,
						lstatSync(file),
						false,
						false,
						"rename",
						() => {},
					);
				},
			);
			try {
				wp.watch({ files: [file], startTime: 0 });
				await ready(wp);
				assert.ok(changed.includes(file));
				assert.deepStrictEqual(removed, []);
			} finally {
				missingSpy.mockRestore();
				statSpy.mockRestore();
				wp.close();
			}
		},
	);

	it.each(["missing", "file", "directory"])(
		"handles a %s path when a watcher attaches after ENOENT during the initial scan",
		async (kind) => {
			testHelper.file("a");
			const file = path.join(fixtures, "a");
			const other = path.join(fixtures, "b");
			const wp = new Watchpack({ poll: true });
			/** @type {string[]} */
			const removed = [];
			wp.on("remove", (target) => removed.push(target));
			const { lstatSync } = gracefulFs;
			const statSpy = spyOn(gracefulFs, "lstatSync").mockImplementation(
				(target, ...args) => {
					if (target === file) fs.unlinkSync(file);
					return lstatSync(target, ...args);
				},
			);
			const { setMissing } = DirectoryWatcher.prototype;
			const missingSpy = spyOn(
				DirectoryWatcher.prototype,
				"setMissing",
			).mockImplementation(
				/**
				 * @param {string} target target path
				 * @param {boolean} initial initial scan
				 * @param {import("../lib").EventType} type event type
				 * @this {DirectoryWatcher}
				 */ function missingDuringScan(target, initial, type) {
					setMissing.call(this, target, initial, type);
					if (target === file && initial) {
						wp.watch({ files: [file, other], startTime: 0 });
						if (kind !== "missing") {
							// Recreated before the queued attach notification runs.
							if (kind === "directory") fs.mkdirSync(file);
							else testHelper.file("a");
							this.applyStats(
								file,
								lstatSync(file),
								false,
								false,
								"rename",
								() => {},
							);
						}
					}
				},
			);
			try {
				wp.watch({ files: [other], startTime: 0 });
				await ready(wp);
				// Also wait for removals queued by the attach path.
				await new Promise((resolve) => {
					process.nextTick(resolve);
				});
				assert.deepStrictEqual(
					removed.filter((target) => target === file),
					kind === "missing" ? [file] : [],
				);
			} finally {
				missingSpy.mockRestore();
				statSpy.mockRestore();
				wp.close();
			}
		},
	);

	it("does not emit ready when closed or paused first", async () => {
		testHelper.dir("dir");
		await tick(200);
		const wp = new Watchpack({});
		let readyCount = 0;
		wp.on("ready", () => {
			readyCount++;
		});
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		wp.pause();
		await tick(300);
		const wp2 = new Watchpack({});
		wp2.on("ready", () => {
			readyCount++;
		});
		wp2.watch({ directories: [path.join(fixtures, "dir")] });
		wp2.close();
		await tick(300);
		assert.strictEqual(readyCount, 0);
		wp.close();
	});

	if (symlinksSupported) {
		it.each(["default", "awaitWriteFinish", "ignored"])(
			"handles outside symlink target deletion and recreation (%s)",
			async (mode) => {
				testHelper.dir("ctx");
				testHelper.dir("out");
				testHelper.file(path.join("out", "file.js"));
				const dir = path.join(fixtures, "ctx");
				const target = path.join(fixtures, "out", "file.js");
				const link = path.join(dir, "link.js");
				testHelper.symlinkFile(path.join("ctx", "link.js"), target);
				let ignoreLink = false;
				const wp = new Watchpack({
					followSymlinks: true,
					aggregateTimeout: 50,
					awaitWriteFinish: mode === "awaitWriteFinish" && {
						stabilityThreshold: 100,
						pollInterval: 20,
					},
					ignored: (file) => ignoreLink && file === link,
				});
				/** @type {string[]} */
				const changed = [];
				/** @type {string[]} */
				const removed = [];
				/** @type {[Set<string>, Set<string>][]} */
				const aggregated = [];
				wp.on("change", (file) => changed.push(file));
				wp.on("remove", (file) => removed.push(file));
				wp.on("aggregated", (changes, removals) =>
					aggregated.push([changes, removals]),
				);
				try {
					wp.watch({ directories: [dir] });
					await ready(wp);
					// Directory readiness does not wait for file-target watchers.
					const targetDirectory = /** @type {DirectoryWatcher} */ (
						wp.watcherManager.directoryWatchers.get(path.dirname(target))
					);
					await new Promise((resolve) => {
						targetDirectory.whenReady(() => resolve(undefined));
					});
					await tick(300);
					changed.length = 0;
					aggregated.length = 0;
					if (mode === "awaitWriteFinish") {
						testHelper.file(path.join("out", "file.js"));
						await waitFor(() =>
							Boolean(wp._pendingWrites && wp._pendingWrites.size > 0),
						);
						assert.ok(
							wp._pendingWrites !== undefined && wp._pendingWrites.size > 0,
						);
					}
					const before = wp.getTimeInfoEntries().get(link);
					const beforeSnapshot = { ...before };
					ignoreLink = mode === "ignored";
					fs.unlinkSync(target);
					if (ignoreLink) {
						await waitFor(() => !targetDirectory.files.has(target));
						testHelper.file(path.join("out", "file.js"));
						await waitFor(() => targetDirectory.files.has(target));
						await tick(150);
						assert.deepStrictEqual(changed, []);
						assert.deepStrictEqual(aggregated, []);
						assert.deepStrictEqual(before, beforeSnapshot);
						return;
					}
					await waitFor(() => aggregated.length > 0);
					assert.ok(changed.includes(link));
					assert.deepStrictEqual(removed, []);
					assert.deepStrictEqual(aggregated, [[new Set([dir]), new Set()]]);
					if (mode === "awaitWriteFinish") {
						// a late event of the link can start a check that finds the
						// target gone; it is dropped after stabilityThreshold, unreported
						await waitFor(() =>
							Boolean(wp._pendingWrites && wp._pendingWrites.size === 0),
						);
						assert.strictEqual(wp._pendingWrites && wp._pendingWrites.size, 0);
						assert.deepStrictEqual(aggregated, [[new Set([dir]), new Set()]]);
					}
					assert.strictEqual(fs.lstatSync(link).isSymbolicLink(), true);
					const missing = wp.getTimeInfoEntries().get(link);
					const missingSnapshot = { ...missing };
					assert.ok(missing);
					assert.notStrictEqual(missing, before);
					assert.deepStrictEqual(before, beforeSnapshot);

					changed.length = 0;
					aggregated.length = 0;
					testHelper.file(path.join("out", "file.js"));
					await waitFor(() => aggregated.length > 0);
					assert.ok(changed.includes(link));
					assert.deepStrictEqual(removed, []);
					assert.deepStrictEqual(aggregated, [[new Set([dir]), new Set()]]);
					assert.deepStrictEqual(missing, missingSnapshot);
					assert.notStrictEqual(wp.getTimeInfoEntries().get(link), missing);
				} finally {
					wp.close();
				}
			},
		);

		it("waits for the symlinks a reused directory watcher starts to follow", async () => {
			testHelper.dir("p");
			testHelper.dir("target");
			testHelper.file(path.join("p", "a"));
			testHelper.file(path.join("target", "deep"));
			testHelper.symlinkDir(
				path.join("p", "link"),
				path.join(fixtures, "target"),
			);
			await tick(200);
			const wp = new Watchpack({ followSymlinks: true });
			// scans "p" without nested watching
			wp.watch({ files: [path.join(fixtures, "p", "a")] });
			await ready(wp);
			// reuses the scanned watcher of "p", which follows "link" now
			wp.watch({ directories: [path.join(fixtures, "p")] });
			await ready(wp);
			assert.ok(
				wp.getTimeInfoEntries().get(path.join(fixtures, "p", "link", "deep")),
			);
			wp.close();
		});

		it("waits for a symlink resolution that supersedes one of the discovery", async () => {
			testHelper.dir("p");
			testHelper.dir("target");
			testHelper.file(path.join("p", "a"));
			testHelper.file(path.join("target", "deep"));
			testHelper.symlinkDir(
				path.join("p", "link"),
				path.join(fixtures, "target"),
			);
			await tick(200);
			const link = path.join(fixtures, "p", "link");
			const target = path.join(fixtures, "target");
			/** @type {DirectoryWatcher | undefined} */
			let owner;
			const { resolveSymlink } = DirectoryWatcher.prototype;
			const { stat } = gracefulFs;
			let armed = false;
			let slow = false;
			const resolveSpy = spyOn(
				DirectoryWatcher.prototype,
				"resolveSymlink",
			).mockImplementation(
				/**
				 * @this {DirectoryWatcher}
				 * @param {string} itemPath symlink
				 * @param {Parameters<DirectoryWatcher["resolveSymlink"]>[1]} callback callback
				 */
				function resolveSymlinkSpy(itemPath, callback) {
					if (itemPath === link) owner = this;
					resolveSymlink.call(this, itemPath, callback);
				},
			);
			/**
			 * @param {string} file file
			 * @param {(err: NodeJS.ErrnoException | null, stats: import("fs").Stats) => void} callback callback
			 */
			const slowStat = (file, callback) => {
				if (file === target && slow) {
					// the superseding resolution finishes last
					slow = false;
					setTimeout(() => stat(file, callback), 150);
				} else if (file === target && armed) {
					// while the discovery waits here, an event resolves the link anew
					armed = false;
					slow = true;
					/** @type {DirectoryWatcher} */
					(owner).applyStats(
						link,
						gracefulFs.lstatSync(link),
						false,
						false,
						"change",
						() => {},
					);
					setTimeout(() => stat(file, callback), 50);
				} else {
					stat(file, callback);
				}
			};
			const statSpy = spyOn(gracefulFs, "stat").mockImplementation(
				/** @type {typeof gracefulFs.stat} */ (
					/** @type {unknown} */ (slowStat)
				),
			);
			try {
				const wp = new Watchpack({ followSymlinks: true });
				wp.watch({ files: [path.join(fixtures, "p", "a")] });
				await ready(wp);
				armed = true;
				wp.watch({ directories: [path.join(fixtures, "p")] });
				await ready(wp);
				assert.strictEqual(armed, false);
				assert.ok(wp.getTimeInfoEntries().get(path.join(link, "deep")));
				wp.close();
			} finally {
				resolveSpy.mockRestore();
				statSpy.mockRestore();
			}
		});

		it("waits for the scan of a symlink retargeted during the scan of its old target", async () => {
			testHelper.dir("p");
			testHelper.dir("t1");
			testHelper.dir("t2");
			testHelper.file(path.join("t1", "one"));
			testHelper.file(path.join("t2", "two"));
			testHelper.symlinkDir(path.join("p", "link"), path.join(fixtures, "t1"));
			await tick(200);
			const dir = path.join(fixtures, "p");
			const link = path.join(dir, "link");
			const { readdir } = gracefulFs;
			/** @type {(() => void)[]} */
			const held = [];
			const readdirSpy = spyOn(gracefulFs, "readdir").mockImplementation(
				/** @type {typeof gracefulFs.readdir} */ (
					/** @type {unknown} */ (
						/**
						 * @param {string} item directory
						 * @param {(err: NodeJS.ErrnoException | null, items: string[]) => void} callback callback
						 */
						(item, callback) => {
							if (item === link) {
								// the scans of the link's targets wait for the test
								held.push(() => readdir(item, callback));
							} else {
								readdir(item, callback);
							}
						}
					)
				),
			);
			try {
				const wp = new Watchpack({ followSymlinks: true });
				let readyCount = 0;
				wp.on("ready", () => readyCount++);
				wp.watch({ directories: [dir] });
				// the scan of the old target is under way
				await waitFor(() => held.length === 1);
				await tick(100);
				const owner = wp.watcherManager.directoryWatchers.get(dir);
				if (!owner) throw new Error("watcher not found");
				fs.unlinkSync(link);
				fs.symlinkSync(path.join(fixtures, "t2"), link, "dir");
				owner.applyStats(
					link,
					fs.lstatSync(link),
					false,
					false,
					"change",
					() => {},
				);
				// the scan of the new target is under way
				await waitFor(() => held.length === 2);
				await tick(100);
				assert.strictEqual(readyCount, 0);
				for (const release of held) release();
				await waitFor(() => readyCount > 0);
				assert.strictEqual(readyCount, 1);
				assert.ok(wp.getTimeInfoEntries().get(path.join(link, "two")));
				wp.close();
			} finally {
				readdirSpy.mockRestore();
			}
		});
	}
});
