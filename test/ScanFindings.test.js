"use strict";

const fs = require("fs");
const path = require("path");
const LinkResolver = require("../lib/LinkResolver");
const getWatcherManager = require("../lib/getWatcherManager");
const Watchpack = require("../lib/index");
const reducePlan = require("../lib/reducePlan");
const globToRegExp = require("../lib/util/globToRegExp");
const watchEventSource = require("../lib/watchEventSource");
const TestHelper = require("./helpers/TestHelper");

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

/**
 * @param {string} glob glob
 * @returns {RegExp} the regexp watchpack builds for an `ignored` glob
 */
const ignoredRegExp = (glob) => new RegExp(`^${globToRegExp(glob)}(?:$|\\/)`);

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

describe("globToRegExp", () => {
	it("should match a globstar that ends a brace alternative (HLB9T429)", () => {
		const regexp = ignoredRegExp("{dist/**/,build}");
		expect(regexp.test("dist/a")).toBe(true);
		expect(regexp.test("dist/a/b")).toBe(true);
		expect(regexp.test("build")).toBe(true);
		expect(regexp.test("src/a")).toBe(false);

		const group = ignoredRegExp("**/{node_modules,}");
		expect(group.test("a/b")).toBe(true);
		expect(group.test("a/node_modules")).toBe(true);
	});

	it("should match line terminators with a trailing globstar (ADQJEKAR)", () => {
		const regexp = ignoredRegExp("a/**");
		expect(regexp.test("a/x\ny")).toBe(true);
		expect(regexp.test("a/x\r\ny/z")).toBe(true);
	});

	it("should read nested brace groups", () => {
		expect(globToRegExp("{a,{b,c},d}")).toBe("(a|(b|c)|d)");
		const regexp = ignoredRegExp("{a,{b,c},d}");
		expect(regexp.test("d")).toBe(true);
		expect(regexp.test("c,d")).toBe(false);
	});
});

describe("LinkResolver with symlinks", () => {
	if (symlinksSupported) {
		describe("LinkResolver", () => {
			beforeEach((done) => {
				testHelper.before(done);
			});

			afterEach((done) => {
				testHelper.after(done);
			});

			it("should stop at a symlink loop without duplicates (85XFAJ3Z, ONR41VZ3)", () => {
				fs.symlinkSync("loop-b", path.join(fixtures, "loop-a"));
				fs.symlinkSync("loop-a", path.join(fixtures, "loop-b"));
				const result = new LinkResolver().resolve(
					path.join(fixtures, "loop-a"),
				);
				expect(new Set(result).size).toBe(result.length);
				expect(result).toContain(path.join(fixtures, "loop-a"));
				expect(result).toContain(path.join(fixtures, "loop-b"));
			});

			it("should resolve `..` after a symlinked directory as the OS does (I8GSIITW)", () => {
				testHelper.dir("real");
				testHelper.dir(path.join("real", "deep"));
				testHelper.file(path.join("real", "f"));
				testHelper.dir("w");
				fs.symlinkSync(
					path.join("..", "real", "deep"),
					path.join(fixtures, "w", "sub"),
				);
				// not path.join, which would drop the `..` as text
				fs.symlinkSync(
					["sub", "..", "f"].join(path.sep),
					path.join(fixtures, "w", "link"),
				);
				const result = new LinkResolver().resolve(
					path.join(fixtures, "w", "link"),
				);
				expect(result[0]).toBe(
					fs.realpathSync.native(path.join(fixtures, "w", "link")),
				);
				expect(result).toContain(path.join(fixtures, "w", "sub"));
				expect(result).toContain(path.join(fixtures, "w", "link"));
				expect(new Set(result).size).toBe(result.length);
			});

			it("should treat a path below a file as no link (ZKQ9OFDP)", () => {
				testHelper.file("a-file");
				const target = path.join(fixtures, "a-file", "below");
				expect(new LinkResolver().resolve(target)).toEqual([target]);
			});
		});
	} else {
		it("symlinks (not supported in this environment)", () => {
			expect(symlinksSupported).toBe(false);
		});
	}
});

describe("watchEventSource", () => {
	it("should not throw for a rename event without filename (8FLDLG8P)", () => {
		const fakeWatcher = /** @type {import("fs").FSWatcher} */ (
			/** @type {unknown} */ ({ emit: () => true })
		);
		/** @type {[string, string][]} */
		const calls = [];
		const handler = watchEventSource.createHandleChangeEvent(
			fakeWatcher,
			path.join(fixtures, "dir"),
			(type, filename) => calls.push([type, filename]),
		);
		expect(() =>
			handler("rename", /** @type {string} */ (/** @type {unknown} */ (null))),
		).not.toThrow();
		expect(calls).toEqual([["rename", null]]);
	});
});

describe("reducePlan with symlinks", () => {
	if (symlinksSupported) {
		describe("reducePlan", () => {
			beforeEach((done) => {
				testHelper.before(done);
			});

			afterEach((done) => {
				testHelper.after(done);
			});

			it("should not merge across a symlinked directory (ZSU9R3OA)", () => {
				testHelper.dir("target");
				testHelper.dir(path.join("target", "x"));
				testHelper.dir(path.join("target", "y"));
				testHelper.dir("root");
				testHelper.dir(path.join("root", "z"));
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(fixtures, "root", "link"),
					"dir",
				);
				const plan = new Map([
					[path.join(fixtures, "root", "link", "x"), "a"],
					[path.join(fixtures, "root", "link", "y"), "b"],
					[path.join(fixtures, "root", "z"), "c"],
				]);
				const reduced = reducePlan(plan, 1);
				for (const [root, entries] of reduced) {
					for (const target of entries.values()) {
						const rel = path.relative(root, target);
						// no merge root above the link holds a path behind it
						expect(
							rel.split(path.sep).includes("link") &&
								!root.includes(`${path.sep}link`),
						).toBe(false);
					}
				}
			});
		});
	} else {
		it("symlinks (not supported in this environment)", () => {
			expect(symlinksSupported).toBe(false);
		});
	}
});

describe("getWatcherManager", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should watch a directory with a trailing slash as the directory (AS9G4JMP)", () => {
		testHelper.dir("trailing");
		const manager = getWatcherManager({});
		const watcher = manager.watchDirectory(
			`${path.join(fixtures, "trailing")}${path.sep}`,
		);
		expect(watcher.directoryWatcher.path).toBe(path.join(fixtures, "trailing"));
		expect(watcher.path).toBe(path.join(fixtures, "trailing"));
		watcher.close();
	});
});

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
		expect(dw.closed).toBe(false);
		second.close();
		expect(dw.closed).toBe(true);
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
		expect(calls).toBe(2);
		for (const w of watchers) w.close();
		done();
	});

	it("should scan again when a rescan was requested mid-scan (NR9SFW12)", (done) => {
		testHelper.file("a");
		const dw = createDirectoryWatcher(fixtures);
		const w = dw.watch(fixtures);
		testHelper.tick(300, () => {
			dw.doScan(false);
			dw.doScan(false);
			dw.doScan(false);
			testHelper.tick(300, () => {
				expect(dw.scanning).toBe(false);
				expect(dw.scanAgain).toBe(false);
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
		expect(dw.removedTimes.size).toBe(1000);
		expect(dw.removedTimes.has(path.join(fixtures, "file-1499"))).toBe(true);
		expect(dw.removedTimes.has(path.join(fixtures, "file-0"))).toBe(false);
		w.close();
	});

	it("should keep a single poll timer (FNHLF9KR)", () => {
		const dw = createDirectoryWatcher(fixtures, { poll: 10000 });
		const w = dw.watch(fixtures);
		const clearTimeoutSpy = jest.spyOn(global, "clearTimeout");
		dw.onScanFinished();
		const first = dw.timeout;
		dw.onScanFinished();
		expect(dw.timeout).not.toBe(first);
		expect(clearTimeoutSpy).toHaveBeenCalledWith(first);
		clearTimeoutSpy.mockRestore();
		w.close();
	});

	it("should move an entry between files and directories when its kind changes (C7SRLF3X)", (done) => {
		testHelper.dir("kind");
		const dw = createDirectoryWatcher(fixtures);
		const w = dw.watch(fixtures);
		const target = path.join(fixtures, "kind");
		testHelper.tick(300, () => {
			expect(dw.directories.has(target)).toBe(true);
			dw.setFileTime(target, Date.now(), false, false, "change");
			expect(dw.directories.has(target)).toBe(false);
			expect(dw.files.has(target)).toBe(true);
			dw.setDirectory(target, Date.now(), false, "change");
			expect(dw.files.has(target)).toBe(false);
			expect(dw.directories.has(target)).toBe(true);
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
			expect(files.get(dir)).toBeNull();
			expect(directories.get(dir)).toBeNull();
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
			expect(directories.get(sub)).toBe(entry);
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
					second.on("change", (_file, _mtime, type) => {
						expect(type).toBe("watch (outdated on attach)");
						first.close();
						second.close();
						done();
					});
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
				expect(dw.parentWatcher).not.toBeNull();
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
		expect(dw._symlinkTargetWatchers.size).toBe(0);
	});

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
				expect(removed).toBe(false);
				expect(dw.files.has(path.join(fixtures, name))).toBe(true);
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
					expect(removed).toEqual(["foo"]);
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
				fs.rmSync(dir, { recursive: true });
				fs.mkdirSync(dir);
				testHelper.tick(1000, () => {
					testHelper.file(path.join("replaced", "new"));
					testHelper.tick(1000, () => {
						expect(changes).toContain(path.join(dir, "new"));
						w.close();
						done();
					});
				});
			});
		});
	}
});

describe("Watchpack", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should not emit aggregated after close() in a change listener (D089TSIX)", (done) => {
		testHelper.file("a");
		const w = new Watchpack({ aggregateTimeout: 100 });
		let changes = 0;
		let aggregated = 0;
		w.on("change", () => {
			changes++;
			w.close();
		});
		w.on("aggregated", () => {
			aggregated++;
		});
		w.watch([path.join(fixtures, "a")], [], Date.now());
		testHelper.tick(500, () => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				expect(changes).toBe(1);
				expect(aggregated).toBe(0);
				done();
			});
		});
	});

	it("should report the removal of a watched directory (PYERC1Y4)", (done) => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const w = new Watchpack({ aggregateTimeout: 100 });
		w.on("remove", (file) => {
			expect(file).toBe(dir);
			w.close();
			done();
		});
		w.watch([], [dir], Date.now());
		testHelper.tick(1000, () => {
			testHelper.rm(path.join(fixtures, "dir"));
		});
	});

	it("should keep directory watchers that the next watch() uses (C4FMNA80)", (done) => {
		testHelper.file("a");
		testHelper.file("b");
		const w = new Watchpack({});
		w.watch([path.join(fixtures, "a")], [], Date.now());
		const dw = /** @type {import("../lib/index").DirectoryWatcher} */ (
			w.watcherManager.directoryWatchers.get(fixtures)
		);
		w.watch([path.join(fixtures, "b")], [], Date.now());
		expect(w.watcherManager.directoryWatchers.get(fixtures)).toBe(dw);
		expect(dw.closed).toBe(false);
		w.close();
		done();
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
						expect(changes).toContain(path.join(dir, "link", "inner"));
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
				expect(w.watcherManager.directoryWatchers.size).toBeLessThan(15);
				w.close();
				done();
			});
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
				expect(dw._symlinkTargetWatchers.size).toBe(1);
				fs.unlinkSync(path.join(dir, "link"));
				testHelper.tick(1000, () => {
					expect(dw._symlinkTargetWatchers.size).toBe(0);
					w.close();
					done();
				});
			});
		});
	}
});
