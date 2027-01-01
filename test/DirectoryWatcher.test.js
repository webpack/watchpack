"use strict";

const assert = require("assert");
const path = require("path");
const { performance } = require("perf_hooks");
const fs = require("graceful-fs");
const DirectoryWatcher = require("../lib/DirectoryWatcher");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	restoreAllMocks,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

/** @typedef {import("../lib/DirectoryWatcher").DirectoryWatcherOptions} DirectoryWatcherOptions */

/** @type {DirectoryWatcherOptions} */
const EMPTY_OPTIONS = {};
const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

/** @type {DirectoryWatcher[]} */
const openWatchers = [];

/**
 * @param {string} directoryPath directory path
 * @param {DirectoryWatcherOptions} options options
 * @returns {DirectoryWatcher} directory watcher
 */
function getDirectoryWatcher(directoryPath, options) {
	const directoryWatcher = new DirectoryWatcher(
		getWatcherManager(options),
		directoryPath,
		options,
	);
	openWatchers.push(directoryWatcher);
	const orgClose = directoryWatcher.close;
	directoryWatcher.close = function close() {
		orgClose.call(this);
		const idx = openWatchers.indexOf(directoryWatcher);
		if (idx < 0) throw new Error("DirectoryWatcher was already closed");
		openWatchers.splice(idx, 1);
	};
	return directoryWatcher;
}

setDefaultTimeout(10000);

describe("DirectoryWatcher", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(() => {
			for (const watchers of openWatchers) {
				console.log(`DirectoryWatcher (${watchers.path}) was not closed.`);
				watchers.close();
			}

			done();
		});
	});

	it("counts the lowercased names of known directories", async () => {
		const dw = getDirectoryWatcher(fixtures, {});
		const w = dw.watch(path.join(fixtures, "a"));
		const end = Date.now() + 5000;
		while (dw.initialScan) {
			if (Date.now() > end) throw new Error("timed out");
			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}
		// set the entries directly: names that differ only by case cannot both
		// exist on a case-insensitive file system
		const lower = path.join(fixtures, "sub");
		const upper = path.join(fixtures, "SUB");
		dw.setDirectoryEntry(lower, true);
		dw.setDirectoryEntry(upper, true);
		assert.deepStrictEqual(
			[...dw.directoriesWithoutCase],
			[[lower.toLowerCase(), 2]],
		);
		// an unrelated name returns before looking through the directories
		const keys = spyOn(dw.directories, "keys");
		assert.strictEqual(
			dw.getDirectoryWithOtherCase(path.join(fixtures, "other")),
			undefined,
		);
		assert.strictEqual(keys.mock.calls.length, 0);
		keys.mockRestore();

		dw.deleteDirectoryEntry(upper);
		assert.deepStrictEqual(
			[...dw.directoriesWithoutCase],
			[[lower.toLowerCase(), 1]],
		);
		dw.deleteDirectoryEntry(lower);
		assert.strictEqual(dw.directoriesWithoutCase.size, 0);
		// the last watcher closes the directory watcher
		w.close();
	});

	describe("a directory named in other casing", () => {
		/**
		 * @returns {Promise<{ dw: import("../lib/DirectoryWatcher"), close: () => void }>} a directory watcher whose initial scan is done
		 */
		const scanned = async () => {
			const dw = getDirectoryWatcher(fixtures, {});
			const w = dw.watch(path.join(fixtures, "a"));
			const end = Date.now() + 5000;
			while (dw.initialScan) {
				if (Date.now() > end) throw new Error("timed out");
				await new Promise((resolve) => {
					setTimeout(resolve, 20);
				});
			}
			// the last watcher closes the directory watcher
			return { dw, close: () => w.close() };
		};

		afterEach(() => {
			restoreAllMocks();
		});

		it("ignores the removal of an unknown directory", async () => {
			const { dw, close } = await scanned();
			dw.setDirectoryEntry(path.join(fixtures, "sub"), true);
			dw.deleteDirectoryEntry(path.join(fixtures, "SUB"));
			assert.deepStrictEqual(
				[...dw.directoriesWithoutCase],
				[[path.join(fixtures, "sub").toLowerCase(), 1]],
			);
			close();
		});

		it("decides nothing while the known directory is gone", async () => {
			const { dw, close } = await scanned();
			dw.caseInsensitive = undefined;
			dw.setDirectoryEntry(path.join(fixtures, "sub"), true);
			assert.strictEqual(
				dw.getDirectoryWithOtherCase(path.join(fixtures, "SUB")),
				undefined,
			);
			assert.strictEqual(dw.caseInsensitive, undefined);
			close();
		});

		it("decides nothing when the known directory goes away meanwhile", async () => {
			testHelper.dir("sub");
			const { dw, close } = await scanned();
			dw.caseInsensitive = undefined;
			const sub = path.join(fixtures, "sub");
			const upper = path.join(fixtures, "SUB");
			if (fs.existsSync(upper)) {
				// a case-insensitive file system has no missing name to look at
				close();
				return;
			}
			const { existsSync } = fs;
			spyOn(fs, "existsSync").mockImplementation(
				(file) => file !== sub && existsSync(file),
			);
			assert.strictEqual(dw.getDirectoryWithOtherCase(upper), undefined);
			assert.strictEqual(dw.caseInsensitive, undefined);
			close();
		});

		it("learns that case matters from a missing name and asks no more", async () => {
			testHelper.dir("sub");
			const { dw, close } = await scanned();
			dw.caseInsensitive = undefined;
			const upper = path.join(fixtures, "SUB");
			if (fs.existsSync(upper)) {
				// a case-insensitive file system has no missing name to look at
				close();
				return;
			}
			assert.strictEqual(dw.getDirectoryWithOtherCase(upper), undefined);
			assert.strictEqual(dw.caseInsensitive, false);
			const lstatSync = spyOn(fs, "lstatSync");
			assert.strictEqual(dw.getDirectoryWithOtherCase(upper), undefined);
			assert.strictEqual(lstatSync.mock.calls.length, 0);
			close();
		});
	});

	it("should detect a file creation", (done) => {
		const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
		const a = directoryWatcher.watch(path.join(fixtures, "a"));
		a.on("change", (mtime) => {
			assert.strictEqual(typeof mtime, "number");
			assert.deepStrictEqual(Object.keys(directoryWatcher.getTimes()).sort(), [
				path.join(fixtures, "a"),
			]);
			a.close();
			done();
		});
		testHelper.tick(() => {
			testHelper.file("a");
		});
	});

	it("should detect a file change", (done) => {
		const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
		testHelper.file("a");
		testHelper.tick(1000, () => {
			const a = directoryWatcher.watch(path.join(fixtures, "a"));
			a.on("change", (mtime) => {
				assert.strictEqual(typeof mtime, "number");
				a.close();
				done();
			});
			testHelper.tick(() => {
				testHelper.file("a");
			});
		});
	});

	it("should not detect a file change in initial scan", (done) => {
		testHelper.file("a");
		testHelper.tick(() => {
			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			const a = directoryWatcher.watch(path.join(fixtures, "a"));
			a.on("change", () => {
				assert.strictEqual(true, false);
				throw new Error("should not be detected");
			});
			testHelper.tick(() => {
				a.close();
				done();
			});
		});
	});

	it("should detect a file change in initial scan with start date", (done) => {
		const start = new Date();
		testHelper.tick(1000, () => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
				const a = directoryWatcher.watch(path.join(fixtures, "a"), +start);
				a.on("change", () => {
					assert.strictEqual(true, true);
					a.close();
					done();
				});
			});
		});
	});

	it("should not detect a file change in initial scan without start date", (done) => {
		testHelper.file("a");
		testHelper.tick(200, () => {
			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			const a = directoryWatcher.watch(path.join(fixtures, "a"));
			a.on(
				"change",
				/**
				 * @param {unknown} mtime mtime
				 * @param {unknown} type type
				 */
				(mtime, type) => {
					assert.strictEqual(true, false);
					throw new Error(
						`should not be detected (${type} mtime=${mtime} now=${Date.now()})`,
					);
				},
			);
			testHelper.tick(() => {
				a.close();
				done();
			});
		});
	});

	const IS_OSX = require("os").platform() === "darwin";

	/** @type {Record<"slow" | "fast", number>} */
	// FSEvents coalesces rapid changes, so on macOS the "fast" case needs a
	// larger interval or consecutive writes will be dropped.
	const timings = {
		slow: 300,
		fast: IS_OSX ? 150 : 50,
	};
	for (const name of Object.keys(timings)) {
		const time = timings[/** @type {keyof typeof timings} */ (name)];

		it(`should detect multiple file changes (${name})`, (done) => {
			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			testHelper.file("a");
			testHelper.tick(() => {
				const a = directoryWatcher.watch(path.join(fixtures, "a"));
				let count = 20;
				let wasChanged = false;
				a.on("change", (mtime) => {
					assert.strictEqual(typeof mtime, "number");
					if (!wasChanged) return;
					wasChanged = false;
					if (count-- <= 0) {
						a.close();
						done();
					} else {
						testHelper.tick(time, () => {
							wasChanged = true;
							testHelper.file("a");
						});
					}
				});
				testHelper.tick(() => {
					wasChanged = true;
					testHelper.file("a");
				});
			});
		});
	}

	it("should detect a file removal", (done) => {
		testHelper.file("a");
		const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
		const a = directoryWatcher.watch(path.join(fixtures, "a"));
		a.on("remove", () => {
			assert.strictEqual(true, true);
			a.close();
			done();
		});
		testHelper.tick(() => {
			testHelper.remove("a");
		});
	});

	it("should report directory as initial missing on the second watch when directory doesn't exist", (done) => {
		const wm = getWatcherManager(EMPTY_OPTIONS);
		testHelper.dir("dir1");
		wm.watchDirectory(path.join(fixtures, "dir1"));

		testHelper.tick(() => {
			let initialMissing = false;
			wm.watchDirectory(path.join(fixtures, "dir3")).on(
				"initial-missing",
				() => {
					initialMissing = true;
				},
			);
			testHelper.tick(() => {
				for (const [, w] of wm.directoryWatchers) {
					w.close();
				}
				assert.strictEqual(initialMissing, true);
				done();
			});
		});
	});

	it("should not report directory as initial missing on the second watch when directory exists", (done) => {
		const wm = getWatcherManager(EMPTY_OPTIONS);
		testHelper.dir("dir1");
		wm.watchDirectory(path.join(fixtures, "dir1"));

		testHelper.tick(() => {
			let initialMissing = false;
			wm.watchDirectory(path.join(fixtures, "dir1")).on(
				"initial-missing",
				() => {
					initialMissing = true;
				},
			);
			testHelper.tick(() => {
				for (const [, w] of wm.directoryWatchers) {
					w.close();
				}
				assert.strictEqual(initialMissing, false);
				done();
			});
		});
	});

	if (!Number(process.env.WATCHPACK_POLLING)) {
		it("should log errors emitted from watcher to stderr", (done) => {
			const errorSpy = spyOn(console, "error");
			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			const a = directoryWatcher.watch(path.join(fixtures, "a"));
			if (!directoryWatcher.watcher) {
				done(new Error("No watcher"));
				return;
			}
			directoryWatcher.watcher.emit("error", "error_message");

			testHelper.tick(() => {
				a.close();
				assert.ok(errorSpy.mock.calls.length > 0);
				done();
			});
		});
	}

	describe("permission error suppression (#187)", () => {
		/**
		 * @param {string} code error code to attach
		 * @returns {NodeJS.ErrnoException} fabricated errno error
		 */
		const makeErr = (code) => {
			const err = /** @type {NodeJS.ErrnoException} */ (new Error(code));
			err.code = code;
			return err;
		};

		const IS_WIN = require("os").platform() === "win32";

		// On WSL, scanning `/mnt/c` lists files like `pagefile.sys` whose lstat
		// returns EACCES; on native Windows + Node ≥22.17 the same paths now
		// return EINVAL via libuv; on Linux a lstat that traverses an
		// unmounted device entry (e.g. `/efi`) returns ENODEV. All used to
		// print "Watchpack Error (initial scan): …"; all should be silent.
		const lstatCodes = IS_WIN
			? ["EACCES", "EPERM", "ENODEV", "EINVAL"]
			: ["EACCES", "EPERM", "ENODEV"];
		for (const code of lstatCodes) {
			it(`does not log when an item lstat returns ${code} during initial scan`, (done) => {
				testHelper.file("a");
				testHelper.tick(() => {
					const fs = require("graceful-fs");

					// the scan stats entries synchronously
					const originalLstatSync = fs.lstatSync;

					// eslint-disable-next-line jsdoc/reject-any-type
					/** @type {any} */ (fs).lstatSync = (
						/** @type {string} */ target,
						// eslint-disable-next-line jsdoc/reject-any-type
						/** @type {any[]} */ ...args
					) => {
						if (target.endsWith(`${path.sep}a`)) throw makeErr(code);
						return originalLstatSync(target, ...args);
					};

					const errorSpy = spyOn(console, "error").mockImplementation(() => {});
					const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
					const a = directoryWatcher.watch(path.join(fixtures, "a"));

					testHelper.tick(500, () => {
						// eslint-disable-next-line jsdoc/reject-any-type
						/** @type {any} */ (fs).lstatSync = originalLstatSync;
						a.close();
						const printed = errorSpy.mock.calls
							.map((call) => String(call[0]))
							.filter((msg) => msg.includes("initial scan"));
						errorSpy.mockRestore();
						assert.deepStrictEqual(printed, []);
						done();
					});
				});
			});
		}

		const readdirCodes = IS_WIN
			? ["EACCES", "ENODEV", "EINVAL"]
			: ["EACCES", "ENODEV"];
		for (const code of readdirCodes) {
			it(`does not log when readdir on the watched directory returns ${code}`, (done) => {
				const fs = require("graceful-fs");

				const originalReaddir = fs.readdir;

				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any} */ (fs).readdir = (
					/** @type {string} */ target,
					/** @type {(err: NodeJS.ErrnoException | null) => void} */ cb,
				) => {
					if (target === fixtures) {
						process.nextTick(() => cb(makeErr(code)));
						return;
					}
					originalReaddir(target, cb);
				};

				const errorSpy = spyOn(console, "error").mockImplementation(() => {});
				const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
				const a = directoryWatcher.watch(path.join(fixtures, "a"));

				testHelper.tick(500, () => {
					// eslint-disable-next-line jsdoc/reject-any-type
					/** @type {any} */ (fs).readdir = originalReaddir;
					a.close();
					const printed = errorSpy.mock.calls
						.map((call) => String(call[0]))
						.filter((msg) => msg.includes("initial scan"));
					errorSpy.mockRestore();
					assert.deepStrictEqual(printed, []);
					done();
				});
			});
		}

		const watchEventCodes = IS_WIN
			? ["EACCES", "ENODEV", "EINVAL"]
			: ["EACCES", "ENODEV"];
		for (const code of watchEventCodes) {
			it(`does not log when lstat returns ${code} for a watch event`, (done) => {
				testHelper.file("a");
				testHelper.tick(1000, () => {
					const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
					const a = directoryWatcher.watch(path.join(fixtures, "a"));

					testHelper.tick(500, () => {
						const fs = require("graceful-fs");

						const originalLstat = fs.lstat;
						// eslint-disable-next-line jsdoc/reject-any-type
						/** @type {any} */ (fs).lstat = (
							/** @type {string} */ target,
							/** @type {(err: NodeJS.ErrnoException | null) => void} */ cb,
						) => {
							if (target.endsWith(`${path.sep}a`)) {
								process.nextTick(() => cb(makeErr(code)));
								return;
							}
							originalLstat(target, cb);
						};

						const errorSpy = spyOn(console, "error").mockImplementation(
							() => {},
						);
						directoryWatcher.onWatchEvent("change", "a");
						testHelper.tick(500, () => {
							// eslint-disable-next-line jsdoc/reject-any-type
							/** @type {any} */ (fs).lstat = originalLstat;
							a.close();
							const printed = errorSpy.mock.calls
								.map((call) => String(call[0]))
								.filter((msg) => msg.includes("Watchpack Error (stats)"));
							errorSpy.mockRestore();
							assert.deepStrictEqual(printed, []);
							done();
						});
					});
				});
			});
		}
	});

	describe("EBUSY retry handling (#223)", () => {
		/**
		 * @returns {NodeJS.ErrnoException} EBUSY error
		 */
		const makeEbusy = () => {
			const err = /** @type {NodeJS.ErrnoException} */ (new Error("EBUSY"));
			err.code = "EBUSY";
			return err;
		};

		it("does not emit remove when lstat keeps returning EBUSY", (done) => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
				const a = directoryWatcher.watch(path.join(fixtures, "a"));

				let removed = false;
				a.on("remove", () => {
					removed = true;
				});

				// Wait for the initial scan to finish with the real lstat, then
				// hijack graceful-fs's lstat so every call for "a" returns EBUSY
				// and assert that onWatchEvent does not fall through to a remove.
				testHelper.tick(500, () => {
					const fs = require("graceful-fs");

					const originalLstat = fs.lstat;
					// eslint-disable-next-line jsdoc/reject-any-type
					/** @type {any} */ (fs).lstat = (
						/** @type {string} */ target,
						/** @type {(err: NodeJS.ErrnoException | null) => void} */ cb,
					) => {
						if (target.endsWith(`${path.sep}a`)) {
							process.nextTick(() => cb(makeEbusy()));
							return;
						}
						originalLstat(target, cb);
					};

					directoryWatcher.onWatchEvent("change", "a");
					// 3 retries × 100 ms + buffer.
					testHelper.tick(800, () => {
						// eslint-disable-next-line jsdoc/reject-any-type
						/** @type {any} */ (fs).lstat = originalLstat;
						a.close();
						assert.strictEqual(removed, false);
						done();
					});
				});
			});
		});

		for (const persistent of [true, false]) {
			it(`keeps the process running while it retries only when persistent is ${persistent}`, (done) => {
				testHelper.file("a");
				testHelper.tick(() => {
					const directoryWatcher = getDirectoryWatcher(fixtures, {
						persistent,
					});
					const a = directoryWatcher.watch(path.join(fixtures, "a"));
					testHelper.tick(500, () => {
						const fs = require("graceful-fs");

						const originalLstat = fs.lstat;
						// eslint-disable-next-line jsdoc/reject-any-type
						/** @type {any} */ (fs).lstat = (
							/** @type {string} */ target,
							/** @type {(err: NodeJS.ErrnoException | null) => void} */ cb,
						) => {
							if (target.endsWith(`${path.sep}a`)) {
								process.nextTick(() => cb(makeEbusy()));
								return;
							}
							originalLstat(target, cb);
						};
						/** @type {NodeJS.Timeout[]} */
						const timers = [];
						// `hasRef()` needs Node.js 11: watch `unref()` calls instead
						/** @type {Set<NodeJS.Timeout>} */
						const unrefed = new Set();
						const originalSetTimeout = global.setTimeout;
						const spy = spyOn(global, "setTimeout").mockImplementation(
							(
								/** @type {() => void} */ callback,
								/** @type {number=} */ delay,
							) => {
								const timer = originalSetTimeout(callback, delay);
								if (delay === 100) {
									timers.push(timer);
									const unref = timer.unref.bind(timer);
									timer.unref = () => {
										unrefed.add(timer);
										return unref();
									};
								}
								return timer;
							},
						);

						directoryWatcher.onWatchEvent("change", "a");
						testHelper.tick(200, () => {
							spy.mockRestore();
							// eslint-disable-next-line jsdoc/reject-any-type
							/** @type {any} */ (fs).lstat = originalLstat;
							a.close();
							assert.ok(timers.length > 0);
							assert.deepStrictEqual(
								timers.map((timer) => !unrefed.has(timer)),
								timers.map(() => persistent),
							);
							done();
						});
					});
				});
			});
		}

		it("falls back to the async retry when the scan's lstatSync returns EBUSY", (done) => {
			testHelper.file("a");
			testHelper.tick(() => {
				const fs = require("graceful-fs");

				const originalLstatSync = fs.lstatSync;
				let busy = 0;
				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any} */ (fs).lstatSync = (
					/** @type {string} */ target,
					// eslint-disable-next-line jsdoc/reject-any-type
					/** @type {any[]} */ ...args
				) => {
					if (target.endsWith(`${path.sep}a`)) {
						busy++;
						throw makeEbusy();
					}
					return originalLstatSync(target, ...args);
				};

				const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
				const a = directoryWatcher.watch(path.join(fixtures, "a"));
				let missing = false;
				a.on("initial-missing", () => {
					missing = true;
				});

				testHelper.tick(500, () => {
					// eslint-disable-next-line jsdoc/reject-any-type
					/** @type {any} */ (fs).lstatSync = originalLstatSync;
					const times = directoryWatcher.getTimes();
					a.close();
					assert.ok(busy > 0);
					assert.strictEqual(missing, false);
					assert.ok(times[path.join(fixtures, "a")] > 0);
					done();
				});
			});
		});
	});

	it("scans a directory with more entries than one stat chunk", (done) => {
		const count = 700;
		for (let i = 0; i < count; i++) testHelper.file(`f${i}`);
		testHelper.tick(() => {
			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			const last = directoryWatcher.watch(path.join(fixtures, `f${count - 1}`));
			const poll = () => {
				if (directoryWatcher.initialScan) {
					setTimeout(poll, 50);
					return;
				}
				const times = directoryWatcher.getTimes();
				last.close();
				for (let i = 0; i < count; i++) {
					assert.ok(times[path.join(fixtures, `f${i}`)] > 0);
				}
				done();
			};
			poll();
		});
	});

	it("stats the rest of a scan asynchronously when a stat is slow", (done) => {
		const count = 20;
		for (let i = 0; i < count; i++) testHelper.file(`s${i}`);
		testHelper.tick(() => {
			const fs = require("graceful-fs");

			const originalLstatSync = fs.lstatSync;
			const originalLstat = fs.lstat;
			let syncCalls = 0;
			let asyncCalls = 0;
			// eslint-disable-next-line jsdoc/reject-any-type
			/** @type {any} */ (fs).lstatSync = (
				/** @type {string} */ target,
				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any[]} */ ...args
			) => {
				// only entries of the fixtures: on macOS a watcher of the parent
				// directory scans too
				if (target.startsWith(fixtures + path.sep)) {
					syncCalls++;
					// emulate a network mount; `Date.now()` can be too coarse on
					// Windows to wait out the slow-stat threshold
					const until = performance.now() + 2;
					while (performance.now() < until);
				}
				return originalLstatSync(target, ...args);
			};
			// eslint-disable-next-line jsdoc/reject-any-type
			/** @type {any} */ (fs).lstat = (
				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any[]} */ ...args
			) => {
				if (String(args[0]).startsWith(fixtures + path.sep)) asyncCalls++;
				// eslint-disable-next-line jsdoc/reject-any-type
				return /** @type {any} */ (originalLstat)(...args);
			};
			const restore = () => {
				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any} */ (fs).lstatSync = originalLstatSync;
				// eslint-disable-next-line jsdoc/reject-any-type
				/** @type {any} */ (fs).lstat = originalLstat;
			};

			const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
			// count the calls of the initial scan only: with polling, the
			// next scan can start before a timer here would run
			const originalOnScanFinished = directoryWatcher.onScanFinished;
			/** @type {{ close: () => void } | undefined} */
			let last;
			let finished = false;
			directoryWatcher.onScanFinished = function onScanFinished() {
				if (!finished) {
					finished = true;
					restore();
					const times = directoryWatcher.getTimes();
					/** @type {unknown} */
					let error;
					try {
						assert.strictEqual(syncCalls, 1);
						assert.strictEqual(asyncCalls, count - 1);
						for (let i = 0; i < count; i++) {
							assert.ok(times[path.join(fixtures, `s${i}`)] > 0);
						}
					} catch (err) {
						error = err;
					}
					process.nextTick(() => {
						if (last) last.close();
						done(error);
					});
				}
				return originalOnScanFinished.call(this);
			};
			last = directoryWatcher.watch(path.join(fixtures, `s${count - 1}`));
		});
	});

	it("keeps notifying the other watchers of a path when one closes", (done) => {
		const directoryWatcher = getDirectoryWatcher(fixtures, EMPTY_OPTIONS);
		testHelper.file("a");
		testHelper.tick(1000, () => {
			const target = path.join(fixtures, "a");
			const first = directoryWatcher.watch(target);
			const second = directoryWatcher.watch(target);
			const third = directoryWatcher.watch(target);
			first.on("change", () => {
				done(new Error("a closed watcher was notified"));
			});
			second.close();
			first.close();
			third.on("change", (mtime) => {
				assert.strictEqual(typeof mtime, "number");
				assert.strictEqual(directoryWatcher.closed, false);
				third.close();
				// the last watcher releases the directory watcher
				assert.strictEqual(directoryWatcher.closed, true);
				done();
			});
			testHelper.tick(() => {
				testHelper.file("a");
			});
		});
	});
});
