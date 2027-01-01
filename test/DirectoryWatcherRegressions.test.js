"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { isDeepStrictEqual } = require("util");
const gracefulFs = require("graceful-fs");
const getWatcherManager = require("../lib/getWatcherManager");
const Watchpack = require("../lib/index");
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
/** @typedef {import("../lib/DirectoryWatcher").DirectoryWatcherOptions} DirectoryWatcherOptions */

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

const IS_LINUX = process.platform === "linux";
const FORCES_POLLING = Boolean(
	process.env.WATCHPACK_POLLING && process.env.WATCHPACK_POLLING !== "false",
);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-findings");
	fs.symlinkSync(__dirname, probe, "dir");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

setDefaultTimeout(20000);

describe("DirectoryWatcher", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	/**
	 * @param {string} dir dir
	 * @param {DirectoryWatcherOptions=} options options
	 * @returns {DirectoryWatcher} directory watcher
	 */
	const createDirectoryWatcher = (dir, options = {}) =>
		getWatcherManager(options).getDirectoryWatcher(dir);

	it("should keep the directory watcher when a watcher is closed twice (F6M39Q2L)", (done) => {
		testHelper.file("a");
		const dw = createDirectoryWatcher(fixtures);
		const first = dw.watch(path.join(fixtures, "a"));
		const second = dw.watch(path.join(fixtures, "a"));
		first.close();
		first.close();
		assert.strictEqual(dw.closed, false);
		second.close();
		assert.strictEqual(dw.closed, true);
		done();
	});

	it("should not call watchers added by a listener (S6O5C9O5)", (done) => {
		testHelper.file("a");
		const dw = createDirectoryWatcher(fixtures);
		const target = path.join(fixtures, "a");
		const watchers = [dw.watch(target), dw.watch(target)];
		let calls = 0;
		const onAddedChange = () => {
			calls++;
		};
		const onChange = () => {
			calls++;
			if (calls > 10) throw new Error("loop");
			const added = dw.watch(target);
			watchers.push(added);
			added.on("change", onAddedChange);
		};
		for (const w of watchers) w.on("change", onChange);
		dw.forEachWatcher(target, (w) => w.emit("change", 1, "change"));
		assert.strictEqual(calls, 2);
		for (const w of watchers) w.close();
		done();
	});

	it("should scan again when a rescan was requested mid-scan (NR9SFW12)", (done) => {
		testHelper.file("a");
		const dw = createDirectoryWatcher(fixtures);
		const w = dw.watch(fixtures);
		testHelper.tick(300, () => {
			const readdir = spyOn(gracefulFs, "readdir");
			dw.doScan(false);
			dw.doScan(false);
			dw.doScan(false);
			testHelper.tick(300, () => {
				assert.strictEqual(dw.scanning, false);
				assert.strictEqual(dw.scanAgain, false);
				// the scan that ran and the one queued meanwhile, not discarded
				assert.ok(readdir.mock.calls.length >= 2);
				readdir.mockRestore();
				w.close();
				done();
			});
		});
	});

	it("should bound the removals it remembers (4T5JRFXS)", () => {
		const dw = createDirectoryWatcher(fixtures);
		const w = dw.watch(fixtures);
		for (let i = 0; i < 1500; i++) {
			dw.setRemovedTime(path.join(fixtures, `file-${i}`));
		}
		assert.strictEqual(dw.removedTimes.size, 1000);
		// the keys are the full paths, lower cased
		const key = (/** @type {string} */ name) =>
			path.join(fixtures, name).toLowerCase();
		assert.strictEqual(dw.removedTimes.has(key("file-1499")), true);
		assert.strictEqual(dw.removedTimes.has(key("file-500")), true);
		assert.strictEqual(dw.removedTimes.has(key("file-499")), false);
		w.close();
	});

	it("should keep a single poll timer (FNHLF9KR)", () => {
		const dw = createDirectoryWatcher(fixtures, { poll: 10000 });
		const w = dw.watch(fixtures);
		const clearTimeoutSpy = spyOn(global, "clearTimeout");
		dw.onScanFinished();
		const first = dw.timeout;
		dw.onScanFinished();
		assert.notStrictEqual(dw.timeout, first);
		assert.ok(
			clearTimeoutSpy.mock.calls.some((args) =>
				isDeepStrictEqual(args, [first]),
			),
		);
		clearTimeoutSpy.mockRestore();
		w.close();
	});

	it("should move an entry between files and directories when its kind changes (C7SRLF3X)", (done) => {
		testHelper.dir("kind");
		const dw = createDirectoryWatcher(fixtures);
		const w = dw.watch(fixtures);
		const target = path.join(fixtures, "kind");
		testHelper.tick(300, () => {
			assert.strictEqual(dw.directories.has(target), true);
			dw.setFileTime(target, Date.now(), false, false, "change");
			assert.strictEqual(dw.directories.has(target), false);
			assert.strictEqual(dw.files.has(target), true);
			dw.setDirectory(target, Date.now(), false, "change");
			assert.strictEqual(dw.files.has(target), false);
			assert.strictEqual(dw.directories.has(target), true);
			w.close();
			done();
		});
	});

	it("should report a missing directory as missing in time info entries (CXIZ8JPB)", (done) => {
		const dir = path.join(fixtures, "missing-dir");
		const dw = createDirectoryWatcher(dir);
		const w = dw.watch(dir);
		testHelper.tick(300, () => {
			/** @type {import("../lib/index").TimeInfoEntries} */
			const files = new Map();
			/** @type {import("../lib/index").TimeInfoEntries} */
			const directories = new Map();
			dw.collectTimeInfoEntries(files, directories);
			assert.strictEqual(files.get(dir), null);
			assert.strictEqual(directories.get(dir), null);
			w.close();
			done();
		});
	});

	it("should keep the safe time another watcher gave (CDIH63P3)", (done) => {
		testHelper.dir("sub");
		const sub = path.join(fixtures, "sub");
		const dw = createDirectoryWatcher(sub);
		const w = dw.watch(path.join(sub, "file"));
		testHelper.tick(300, () => {
			const entry = { safeTime: 1234 };
			/** @type {import("../lib/index").TimeInfoEntries} */
			const files = new Map();
			/** @type {import("../lib/index").TimeInfoEntries} */
			const directories = new Map([[sub, entry]]);
			dw.collectTimeInfoEntries(files, directories);
			assert.strictEqual(directories.get(sub), entry);
			w.close();
			done();
		});
	});

	it("should report a change in a subdirectory as outdated on attach (6O12U3OJ)", (done) => {
		testHelper.dir("sub");
		testHelper.file(path.join("sub", "file"));
		const dw = createDirectoryWatcher(fixtures);
		const first = dw.watch(fixtures);
		testHelper.tick(1000, () => {
			const startTime = Date.now();
			testHelper.tick(500, () => {
				testHelper.file(path.join("sub", "file"));
				testHelper.tick(1000, () => {
					const second = dw.watch(fixtures, startTime);
					second.on(
						"change",
						/**
						 * @param {unknown} _file file
						 * @param {unknown} _mtime mtime
						 * @param {unknown} type type
						 */
						(_file, _mtime, type) => {
							assert.strictEqual(type, "watch (outdated on attach)");
							first.close();
							second.close();
							done();
						},
					);
				});
			});
		});
	});

	it("should watch in the parent directory for a missing relative directory (MS8KNULN)", (done) => {
		const cwd = process.cwd();
		process.chdir(fixtures);
		try {
			const dw = createDirectoryWatcher("relative-missing");
			const w = dw.watch("relative-missing");
			testHelper.tick(300, () => {
				assert.notStrictEqual(dw.parentWatcher, null);
				w.close();
				process.chdir(cwd);
				done();
			});
		} catch (err) {
			process.chdir(cwd);
			throw err;
		}
	});

	it("should not watch a symlink target once closed (HV0OEOUC)", () => {
		const dw = createDirectoryWatcher(fixtures, { followSymlinks: true });
		const w = dw.watch(fixtures);
		w.close();
		dw.updateSymlinkTarget(
			path.join(fixtures, "link"),
			path.join(__dirname, "x"),
		);
		assert.strictEqual(dw._symlinkTargetWatchers.size, 0);
	});

	it("should see a link to an ancestor of a directory named like `..app` as a cycle", () => {
		testHelper.dir("..app");
		const dir = path.join(fixtures, "..app");
		const dw = createDirectoryWatcher(dir, { followSymlinks: true });
		const w = dw.watch(dir);
		assert.strictEqual(
			dw.followSymlinkDirectory(
				path.join(dir, "link"),
				fs.realpathSync(fixtures),
			),
			false,
		);
		w.close();
	});

	it("should complete a symlink resolution when closed meanwhile", (done) => {
		const dw = createDirectoryWatcher(fixtures, { followSymlinks: true });
		const w = dw.watch(fixtures);
		dw.resolveSymlink(path.join(fixtures, "link"), (kind) => {
			assert.strictEqual(kind, "stale");
			done();
		});
		w.close();
	});

	if (symlinksSupported) {
		it("should complete a symlink resolution when closed while reading the target", (done) => {
			testHelper.dir("a");
			testHelper.dir(path.join("a", "target"));
			const link = path.join(fixtures, "link");
			fs.symlinkSync(path.join(fixtures, "a", "target"), link, "dir");
			const dw = createDirectoryWatcher(fixtures, { followSymlinks: true });
			// not the directory: without nested watching the scan resolves no
			// symlink, so the only target stat is the one of this resolution
			const w = dw.watch(path.join(fixtures, "other"));
			const { stat } = gracefulFs;
			/** @type {string[]} */
			const closedDuringStat = [];
			/**
			 * @param {string} target target
			 * @param {(err: NodeJS.ErrnoException | null, stats: import("fs").Stats) => void} callback callback
			 */
			const closeFirst = (target, callback) => {
				closedDuringStat.push(target);
				w.close();
				stat(target, callback);
			};
			const spy = spyOn(gracefulFs, "stat").mockImplementationOnce(
				/** @type {typeof gracefulFs.stat} */ (
					/** @type {unknown} */ (closeFirst)
				),
			);
			dw.resolveSymlink(link, (kind) => {
				spy.mockRestore();
				assert.deepStrictEqual(closedDuringStat, [
					fs.realpathSync(path.join(fixtures, "a", "target")),
				]);
				assert.strictEqual(dw.closed, true);
				assert.strictEqual(kind, "stale");
				done();
			});
		});

		it("should resolve a symlink as other when its target cannot be read", (done) => {
			testHelper.dir("a");
			testHelper.dir(path.join("a", "target"));
			const link = path.join(fixtures, "link");
			fs.symlinkSync(path.join(fixtures, "a", "target"), link, "dir");
			const dw = createDirectoryWatcher(fixtures, { followSymlinks: true });
			const w = dw.watch(path.join(fixtures, "other"));
			/** @type {string[]} */
			const failed = [];
			/**
			 * @param {string} target target
			 * @param {(err: NodeJS.ErrnoException | null) => void} callback callback
			 */
			const failStat = (target, callback) => {
				failed.push(target);
				// the target goes away between reading the link and its stats
				const err = /** @type {NodeJS.ErrnoException} */ (
					new Error(`ENOENT: no such file or directory, stat '${target}'`)
				);
				err.code = "ENOENT";
				process.nextTick(callback, err);
			};
			const spy = spyOn(gracefulFs, "stat").mockImplementationOnce(
				/** @type {typeof gracefulFs.stat} */ (
					/** @type {unknown} */ (failStat)
				),
			);
			dw.resolveSymlink(link, (kind) => {
				spy.mockRestore();
				try {
					assert.deepStrictEqual(failed, [
						fs.realpathSync(path.join(fixtures, "a", "target")),
					]);
					assert.strictEqual(kind, "other");
				} finally {
					w.close();
				}
				done();
			});
		});
	}

	if (IS_LINUX && !FORCES_POLLING) {
		it("should not report existing NFD names as removed (SYQZKV9I)", (done) => {
			const name = "café";
			testHelper.file(name);
			const dw = createDirectoryWatcher(fixtures);
			const w = dw.watch(path.join(fixtures, name));
			let removed = false;
			w.on("remove", () => {
				removed = true;
			});
			w.on("initial-missing", () => {
				removed = true;
			});
			testHelper.tick(500, () => {
				assert.strictEqual(removed, false);
				assert.strictEqual(dw.files.has(path.join(fixtures, name)), true);
				w.close();
				done();
			});
		});

		it("should route removals by exact name on a case-sensitive file system (K9OQ0YRT)", (done) => {
			testHelper.dir("Foo");
			testHelper.dir("foo");
			const dw = createDirectoryWatcher(fixtures);
			const upper = dw.watch(path.join(fixtures, "Foo"));
			const lower = dw.watch(path.join(fixtures, "foo"));
			/** @type {string[]} */
			const removed = [];
			upper.on("remove", () => removed.push("Foo"));
			lower.on("remove", () => removed.push("foo"));
			testHelper.tick(500, () => {
				testHelper.rm(path.join(fixtures, "foo"));
				testHelper.tick(1000, () => {
					assert.deepStrictEqual(removed, ["foo"]);
					upper.close();
					lower.close();
					done();
				});
			});
		});

		it("should keep watching a directory that is replaced (JX1WLNP5)", (done) => {
			testHelper.dir("replaced");
			const dir = path.join(fixtures, "replaced");
			const dw = createDirectoryWatcher(dir);
			const w = dw.watch(dir);
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(String(file)));
			testHelper.tick(500, () => {
				testHelper.rm(dir);
				fs.mkdirSync(dir);
				testHelper.tick(1000, () => {
					testHelper.file(path.join("replaced", "new"));
					testHelper.tick(1000, () => {
						assert.ok(changes.includes(path.join(dir, "new")));
						w.close();
						done();
					});
				});
			});
		});
	}
});

describe("Watchpack with DirectoryWatcher", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should report the removal of a watched directory (PYERC1Y4)", (done) => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const w = new Watchpack({ aggregateTimeout: 100 });
		w.on("remove", (file) => {
			assert.strictEqual(file, dir);
			w.close();
			done();
		});
		w.watch([], [dir], Date.now());
		testHelper.tick(1000, () => {
			testHelper.rm(path.join(fixtures, "dir"));
		});
	});

	if (symlinksSupported && !FORCES_POLLING) {
		it("should follow a symlinked directory created while watching (YO62UQ09)", (done) => {
			testHelper.dir("dir");
			testHelper.dir("target");
			testHelper.file(path.join("target", "inner"));
			const dir = path.join(fixtures, "dir");
			const w = new Watchpack({ aggregateTimeout: 100, followSymlinks: true });
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(file));
			w.watch([], [dir], Date.now());
			testHelper.tick(1000, () => {
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(dir, "link"),
					"dir",
				);
				testHelper.tick(1000, () => {
					testHelper.file(path.join("target", "inner"));
					testHelper.tick(1000, () => {
						assert.ok(changes.includes(path.join(dir, "link", "inner")));
						w.close();
						done();
					});
				});
			});
		});

		it("should stop at symlink cycles between linked packages (HEIJ69LC)", (done) => {
			for (const name of ["a", "b", "c"]) {
				testHelper.dir(name);
				testHelper.dir(path.join(name, "nm"));
			}
			testHelper.dir("app");
			for (const [from, to] of [
				["a", "b"],
				["a", "c"],
				["b", "a"],
				["b", "c"],
				["c", "a"],
				["c", "b"],
			]) {
				fs.symlinkSync(
					path.join(fixtures, to),
					path.join(fixtures, from, "nm", to),
					"dir",
				);
			}
			fs.symlinkSync(
				path.join(fixtures, "a"),
				path.join(fixtures, "app", "a"),
				"dir",
			);
			const w = new Watchpack({ followSymlinks: true });
			w.watch([], [path.join(fixtures, "app")], Date.now());
			testHelper.tick(2000, () => {
				assert.ok(w.watcherManager.directoryWatchers.size < 15);
				w.close();
				done();
			});
		});

		/**
		 * @param {InstanceType<typeof Watchpack>} w watchpack
		 * @param {string[]} changes changes
		 * @param {string} expected expected change
		 * @param {() => void} done done
		 */
		const expectChangeInTarget = (w, changes, expected, done) => {
			testHelper.tick(1000, () => {
				changes.length = 0;
				testHelper.file(path.join("target", "inner"));
				testHelper.tick(1000, () => {
					assert.ok(changes.includes(expected));
					w.close();
					done();
				});
			});
		};

		it("should follow another link to a directory when the followed one is removed", (done) => {
			testHelper.dir("dir");
			testHelper.dir("target");
			testHelper.file(path.join("target", "inner"));
			const dir = path.join(fixtures, "dir");
			for (const name of ["link1", "link2"]) {
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(dir, name),
					"dir",
				);
			}
			const w = new Watchpack({ aggregateTimeout: 100, followSymlinks: true });
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(file));
			w.watch([], [dir], Date.now());
			testHelper.tick(1000, () => {
				const dw = /** @type {import("../lib/index").DirectoryWatcher} */ (
					w.watcherManager.directoryWatchers.get(dir)
				);
				const followed = [
					.../** @type {Map<string, string>} */ (
						dw._followedSymlinkDirs
					).keys(),
				];
				assert.strictEqual(followed.length, 1);
				const survivor =
					followed[0] === path.join(dir, "link1") ? "link2" : "link1";
				fs.unlinkSync(followed[0]);
				expectChangeInTarget(
					w,
					changes,
					path.join(dir, survivor, "inner"),
					done,
				);
			});
		});

		it("should hand over to a link still there when two are removed together", (done) => {
			testHelper.dir("dir");
			testHelper.dir("target");
			testHelper.file(path.join("target", "inner"));
			const dir = path.join(fixtures, "dir");
			const names = ["link1", "link2", "link3"];
			for (const name of names) {
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(dir, name),
					"dir",
				);
			}
			const w = new Watchpack({ aggregateTimeout: 100, followSymlinks: true });
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(file));
			w.watch([], [dir], Date.now());
			testHelper.tick(1000, () => {
				const dw = /** @type {import("../lib/index").DirectoryWatcher} */ (
					w.watcherManager.directoryWatchers.get(dir)
				);
				const [followed] = [
					.../** @type {Map<string, string>} */ (
						dw._followedSymlinkDirs
					).keys(),
				];
				const others = names
					.map((name) => path.join(dir, name))
					.filter((link) => link !== followed);
				// the followed link and the first waiting one go at once
				fs.unlinkSync(followed);
				fs.unlinkSync(others[0]);
				expectChangeInTarget(w, changes, path.join(others[1], "inner"), done);
			});
		});

		if (IS_LINUX) {
			it("should follow a link to a directory named like an ancestor in other case", (done) => {
				testHelper.dir("Tree");
				// `tree` is not `Tree` on a case-sensitive file system
				testHelper.dir("tree");
				testHelper.file(path.join("tree", "inner"));
				const dir = path.join(fixtures, "Tree");
				fs.symlinkSync(
					path.join(fixtures, "tree"),
					path.join(dir, "link"),
					"dir",
				);
				const w = new Watchpack({
					aggregateTimeout: 100,
					followSymlinks: true,
				});
				/** @type {string[]} */
				const changes = [];
				w.on("change", (file) => changes.push(file));
				w.watch([], [dir], Date.now());
				testHelper.tick(1000, () => {
					testHelper.file(path.join("tree", "inner"));
					testHelper.tick(1000, () => {
						assert.ok(changes.includes(path.join(dir, "link", "inner")));
						w.close();
						done();
					});
				});
			});
		}

		if (IS_LINUX) {
			it("should follow a link into a directory named like the watched one in other case", (done) => {
				testHelper.dir("Tree");
				// `tree` is not `Tree` on a case-sensitive file system
				testHelper.dir("tree");
				testHelper.dir(path.join("tree", "pkg"));
				testHelper.file(path.join("tree", "pkg", "inner"));
				const dir = path.join(fixtures, "Tree");
				fs.symlinkSync(
					path.join(fixtures, "tree", "pkg"),
					path.join(dir, "link"),
					"dir",
				);
				const w = new Watchpack({
					aggregateTimeout: 100,
					followSymlinks: true,
				});
				/** @type {string[]} */
				const changes = [];
				w.on("change", (file) => changes.push(file));
				w.watch([], [dir], Date.now());
				testHelper.tick(1000, () => {
					changes.length = 0;
					testHelper.file(path.join("tree", "pkg", "inner"));
					testHelper.tick(1000, () => {
						assert.ok(changes.includes(path.join(dir, "link", "inner")));
						w.close();
						done();
					});
				});
			});
		}

		it("should watch the new target of a link that points elsewhere", (done) => {
			testHelper.dir("dir");
			testHelper.dir("old");
			testHelper.dir("target");
			testHelper.file(path.join("target", "inner"));
			const dir = path.join(fixtures, "dir");
			const link = path.join(dir, "link");
			fs.symlinkSync(path.join(fixtures, "old"), link, "dir");
			const w = new Watchpack({ aggregateTimeout: 100, followSymlinks: true });
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(file));
			w.watch([], [dir], Date.now());
			testHelper.tick(1000, () => {
				fs.unlinkSync(link);
				fs.symlinkSync(path.join(fixtures, "target"), link, "dir");
				expectChangeInTarget(w, changes, path.join(link, "inner"), done);
			});
		});

		it("should not let an ignored link take the target of a visible one", (done) => {
			testHelper.dir("dir");
			testHelper.dir("target");
			testHelper.file(path.join("target", "inner"));
			const dir = path.join(fixtures, "dir");
			for (const name of ["a-ignored", "b-visible"]) {
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(dir, name),
					"dir",
				);
			}
			const w = new Watchpack({
				aggregateTimeout: 100,
				followSymlinks: true,
				ignored: "**/a-ignored",
			});
			/** @type {string[]} */
			const changes = [];
			w.on("change", (file) => changes.push(file));
			w.watch([], [dir], Date.now());
			expectChangeInTarget(
				w,
				changes,
				path.join(dir, "b-visible", "inner"),
				done,
			);
		});

		it("should stop watching the target of a removed symlink (M7NU9LKY)", (done) => {
			testHelper.dir("dir");
			testHelper.file("outside");
			const dir = path.join(fixtures, "dir");
			fs.symlinkSync(path.join(fixtures, "outside"), path.join(dir, "link"));
			const w = new Watchpack({ followSymlinks: true });
			w.watch([], [dir], Date.now());
			testHelper.tick(1000, () => {
				const dw = /** @type {import("../lib/index").DirectoryWatcher} */ (
					w.watcherManager.directoryWatchers.get(dir)
				);
				assert.strictEqual(dw._symlinkTargetWatchers.size, 1);
				fs.unlinkSync(path.join(dir, "link"));
				testHelper.tick(1000, () => {
					assert.strictEqual(dw._symlinkTargetWatchers.size, 0);
					w.close();
					done();
				});
			});
		});
	}
});
