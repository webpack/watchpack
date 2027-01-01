"use strict";

const fs = require("fs");
const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const TestHelper = require("./helpers/TestHelper");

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
	 * @returns {Promise<{ dw: import("../lib/DirectoryWatcher"), targetWatcher: import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").FileWatcherEvents>, link: string, target: string, fileChange: jest.Mock, fileRemove: jest.Mock, directoryChange: jest.Mock, close: () => void }>} subscribed watchers and their events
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
		const fileChange = jest.fn();
		const fileRemove = jest.fn();
		const directoryChange = jest.fn();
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
			expect(symlinksSupported).toBe(false);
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
			expect(fileChange).toHaveBeenCalledTimes(1);
			expect(fileChange).toHaveBeenLastCalledWith(
				snapshot.timestamp,
				"watch (symlink target missing)",
				false,
				"change",
			);
			expect(directoryChange).toHaveBeenCalledTimes(1);
			expect(directoryChange).toHaveBeenLastCalledWith(
				link,
				expect.any(Number),
				"watch (symlink target missing)",
				false,
				"change",
			);
			expect(fileRemove).not.toHaveBeenCalled();
			expect(before).toEqual(snapshot);
			expect(missing).not.toBe(before);

			// The target watcher and a scan can both observe the same loss.
			targetWatcher.emit("remove", "rename");
			expect(fileChange).toHaveBeenCalledTimes(1);
			expect(directoryChange).toHaveBeenCalledTimes(1);
			expect(dw.files.get(link)).toBe(missing);

			fs.writeFileSync(target, "recreated");
			const mtime = +fs.statSync(target).mtime;
			targetWatcher.directoryWatcher.setFileTime(
				target,
				mtime,
				false,
				false,
				"change",
			);
			expect(fileChange).toHaveBeenCalledTimes(2);
			expect(fileChange).toHaveBeenLastCalledWith(
				mtime,
				"change",
				false,
				"change",
			);
			expect(directoryChange).toHaveBeenCalledTimes(2);
			expect(directoryChange).toHaveBeenLastCalledWith(
				link,
				expect.any(Number),
				"change",
				false,
				"change",
			);
			expect(fileRemove).not.toHaveBeenCalled();
			expect(dw.files.get(link)).not.toBe(missing);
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
			expect(dw._missingSymlinkTargets).toEqual(new Set([link]));

			fs.unlinkSync(link);
			dw.setMissing(link, false, "rename");
			expect(fileRemove).toHaveBeenCalledTimes(1);
			expect(fileRemove).toHaveBeenCalledWith("rename", true);
			expect(dw.files.has(link)).toBe(false);
			expect(dw._missingSymlinkTargets).toEqual(new Set());
			expect(dw._symlinkTargetWatchers.has(link)).toBe(false);
			expect(targetWatcher.closed).toBe(true);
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
			expect(dw._missingSymlinkTargets).toEqual(new Set([link]));
			fileChange.mockClear();

			fs.unlinkSync(link);
			fs.writeFileSync(link, "ordinary file");
			const stats = fs.lstatSync(link);
			await new Promise((resolve) => {
				dw.applyStats(link, stats, false, false, "rename", () =>
					resolve(undefined),
				);
			});
			expect(fileChange).toHaveBeenCalledTimes(1);
			expect(fileChange).toHaveBeenCalledWith(
				+stats.mtime,
				"rename",
				false,
				"change",
			);
			expect(fileRemove).not.toHaveBeenCalled();
			expect(dw.files.get(link)).toMatchObject({ timestamp: +stats.mtime });
			expect(dw._missingSymlinkTargets).toEqual(new Set());
			expect(dw._symlinkTargetWatchers.has(link)).toBe(false);
			expect(targetWatcher.closed).toBe(true);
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
			expect(fileChange).toHaveBeenLastCalledWith(
				expect.any(Number),
				"watch (symlink target missing)",
				false,
				"change",
			);
			expect(directoryChange).toHaveBeenLastCalledWith(
				link,
				expect.any(Number),
				"watch (symlink target missing)",
				false,
				"change",
			);
			expect(fileRemove).not.toHaveBeenCalled();
			expect(dw.files.has(link)).toBe(true);
			expect(dw._missingSymlinkTargets).toEqual(new Set([link]));
			expect(targetWatcher.directoryWatcher.files.has(target)).toBe(true);
			expect(targetWatcher.closed).toBe(true);
		} finally {
			close();
		}
	});
});
