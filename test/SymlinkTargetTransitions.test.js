"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { isDeepStrictEqual } = require("util");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");
const { afterEach, beforeEach, describe, fn, it } = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-transitions");
	fs.symlinkSync(__filename, probe, "file");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

describe("Symlink target transitions", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	/**
	 * Creates file and directory subscribers to a followed link. Observations
	 * are driven explicitly so scan ordering does not depend on OS events.
	 * @returns {Promise<{ dw: import("../lib/DirectoryWatcher"), targetWatcher: import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").FileWatcherEvents>, link: string, target: string, fileChange: import("./helpers/runner").Mock, fileRemove: import("./helpers/runner").Mock, directoryChange: import("./helpers/runner").Mock, close: () => void }>} subscribed watchers and their events
	 */
	const followedFile = async () => {
		testHelper.dir("ctx");
		testHelper.dir("out");
		testHelper.file(path.join("out", "file.js"));
		const dir = path.join(fixtures, "ctx");
		const target = path.join(fixtures, "out", "file.js");
		const link = path.join(dir, "link.js");
		fs.symlinkSync(target, link, "file");
		const dw = getWatcherManager({
			followSymlinks: true,
			poll: true,
		}).getDirectoryWatcher(dir);
		const directory = dw.watch(dir);
		const file = dw.watch(link);
		const close = () => {
			file.close();
			directory.close();
		};
		await new Promise((resolve) => {
			dw.whenReady(() => resolve(undefined));
		});
		const targetWatcher = dw._symlinkTargetWatchers.get(link);
		if (targetWatcher === undefined) {
			close();
			throw new Error("The symlink target was not followed");
		}
		await new Promise((resolve) => {
			targetWatcher.directoryWatcher.whenReady(() => resolve(undefined));
		});
		// WATCHPACK_POLLING can override poll: true with a short interval.
		// Stop these watchers' timers before driving the two scan orders.
		for (const watcher of [dw, targetWatcher.directoryWatcher]) {
			if (watcher.timeout) {
				clearTimeout(watcher.timeout);
				watcher.timeout = undefined;
			}
		}
		const fileChange = fn();
		const fileRemove = fn();
		const directoryChange = fn();
		file.on("change", fileChange);
		file.on("remove", fileRemove);
		directory.on("change", directoryChange);
		return {
			dw,
			targetWatcher,
			link,
			target,
			fileChange,
			fileRemove,
			directoryChange,
			close,
		};
	};

	if (!symlinksSupported) {
		it("does not run transition checks without symlink support", () => {
			assert.strictEqual(symlinksSupported, false);
		});

		return;
	}

	it("notifies file and directory subscribers once per target transition", async () => {
		const {
			dw,
			targetWatcher,
			link,
			target,
			fileChange,
			fileRemove,
			directoryChange,
			close,
		} = await followedFile();
		try {
			const before = dw.files.get(link);
			const snapshot = { ...before };
			fs.unlinkSync(target);
			targetWatcher.directoryWatcher.setMissing(target, false, "rename");
			const missing = dw.files.get(link);
			assert.strictEqual(fileChange.mock.calls.length, 1);
			assert.deepStrictEqual(
				fileChange.mock.calls[fileChange.mock.calls.length - 1],
				[snapshot.timestamp, "watch (symlink target missing)", false, "change"],
			);
			assert.strictEqual(directoryChange.mock.calls.length, 1);
			{
				const args =
					directoryChange.mock.calls[directoryChange.mock.calls.length - 1];
				assert.strictEqual(typeof args[1], "number");
				assert.deepStrictEqual(
					[...args.slice(0, 1), ...args.slice(2)],
					[link, "watch (symlink target missing)", false, "change"],
				);
			}
			assert.strictEqual(fileRemove.mock.calls.length, 0);
			assert.deepStrictEqual(before, snapshot);
			assert.notStrictEqual(missing, before);

			// The target watcher and a scan can both observe the same loss.
			targetWatcher.emit("remove", "rename");
			assert.strictEqual(fileChange.mock.calls.length, 1);
			assert.strictEqual(directoryChange.mock.calls.length, 1);
			assert.strictEqual(dw.files.get(link), missing);

			fs.writeFileSync(target, "recreated");
			const mtime = +fs.statSync(target).mtime;
			targetWatcher.directoryWatcher.setFileTime(
				target,
				mtime,
				false,
				false,
				"change",
			);
			assert.strictEqual(fileChange.mock.calls.length, 2);
			assert.deepStrictEqual(
				fileChange.mock.calls[fileChange.mock.calls.length - 1],
				[mtime, "change", false, "change"],
			);
			assert.strictEqual(directoryChange.mock.calls.length, 2);
			{
				const args =
					directoryChange.mock.calls[directoryChange.mock.calls.length - 1];
				assert.strictEqual(typeof args[1], "number");
				assert.deepStrictEqual(
					[...args.slice(0, 1), ...args.slice(2)],
					[link, "change", false, "change"],
				);
			}
			assert.strictEqual(fileRemove.mock.calls.length, 0);
			assert.notStrictEqual(dw.files.get(link), missing);
		} finally {
			close();
		}
	});

	it("forgets a missing target when its dangling link is deleted", async () => {
		const { dw, targetWatcher, link, target, fileRemove, close } =
			await followedFile();
		try {
			fs.unlinkSync(target);
			targetWatcher.directoryWatcher.setMissing(target, false, "rename");
			assert.deepStrictEqual(dw._missingSymlinkTargets, new Set([link]));

			fs.unlinkSync(link);
			dw.setMissing(link, false, "rename");
			assert.strictEqual(fileRemove.mock.calls.length, 1);
			assert.ok(
				fileRemove.mock.calls.some((args) =>
					isDeepStrictEqual(args, ["rename", true]),
				),
			);
			assert.strictEqual(dw.files.has(link), false);
			assert.deepStrictEqual(dw._missingSymlinkTargets, new Set());
			assert.strictEqual(dw._symlinkTargetWatchers.has(link), false);
			assert.strictEqual(targetWatcher.closed, true);
		} finally {
			close();
		}
	});

	it("stops following a dangling link replaced by a regular file", async () => {
		const { dw, targetWatcher, link, target, fileChange, fileRemove, close } =
			await followedFile();
		try {
			fs.unlinkSync(target);
			targetWatcher.directoryWatcher.setMissing(target, false, "rename");
			assert.deepStrictEqual(dw._missingSymlinkTargets, new Set([link]));
			fileChange.mockClear();

			fs.unlinkSync(link);
			fs.writeFileSync(link, "ordinary file");
			const stats = fs.lstatSync(link);
			await new Promise((resolve) => {
				dw.applyStats(link, stats, false, false, "rename", () =>
					resolve(undefined),
				);
			});
			assert.strictEqual(fileChange.mock.calls.length, 1);
			assert.ok(
				fileChange.mock.calls.some((args) =>
					isDeepStrictEqual(args, [+stats.mtime, "rename", false, "change"]),
				),
			);
			assert.strictEqual(fileRemove.mock.calls.length, 0);
			assert.strictEqual(
				/** @type {{ timestamp: number }} */ (dw.files.get(link)).timestamp,
				+stats.mtime,
			);
			assert.deepStrictEqual(dw._missingSymlinkTargets, new Set());
			assert.strictEqual(dw._symlinkTargetWatchers.has(link), false);
			assert.strictEqual(targetWatcher.closed, true);
		} finally {
			close();
		}
	});

	it("reports target loss when the link scan finishes before the target scan", async () => {
		const {
			dw,
			targetWatcher,
			link,
			target,
			fileChange,
			fileRemove,
			directoryChange,
			close,
		} = await followedFile();
		try {
			fs.unlinkSync(target);
			await new Promise((resolve) => {
				dw.applyStats(
					link,
					fs.lstatSync(link),
					false,
					true,
					"scan (file)",
					() => resolve(undefined),
				);
			});
			{
				const args = fileChange.mock.calls[fileChange.mock.calls.length - 1];
				assert.strictEqual(typeof args[0], "number");
				assert.deepStrictEqual(
					[...args.slice(0, 0), ...args.slice(1)],
					["watch (symlink target missing)", false, "change"],
				);
			}
			{
				const args =
					directoryChange.mock.calls[directoryChange.mock.calls.length - 1];
				assert.strictEqual(typeof args[1], "number");
				assert.deepStrictEqual(
					[...args.slice(0, 1), ...args.slice(2)],
					[link, "watch (symlink target missing)", false, "change"],
				);
			}
			assert.strictEqual(fileRemove.mock.calls.length, 0);
			assert.strictEqual(dw.files.has(link), true);
			assert.deepStrictEqual(dw._missingSymlinkTargets, new Set([link]));
			assert.strictEqual(
				targetWatcher.directoryWatcher.files.has(target),
				true,
			);
			assert.strictEqual(targetWatcher.closed, true);
		} finally {
			close();
		}
	});
});
