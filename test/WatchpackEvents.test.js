"use strict";

const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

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
		const steps = [
			() => testHelper.file(path.join("dir", "a")),
			() => testHelper.file(path.join("dir", "a")),
			() => testHelper.dir(path.join("dir", "sub")),
			() => testHelper.remove(path.join("dir", "a")),
			() => testHelper.remove(path.join("dir", "sub")),
		];
		for (const step of steps) {
			step();
			await tick(300);
		}
		wp.close();
		/**
		 * @param {ChangeKind} kind kind
		 * @param {string} file file
		 * @returns {[ChangeKind, string, number | null] | undefined} first matching event
		 */
		const find = (kind, file) =>
			events.find((event) => event[0] === kind && event[1] === file);
		expect(find("add", path.join("dir", "a"))).toBeDefined();
		expect(find("change", path.join("dir", "a"))).toBeDefined();
		expect(find("add-dir", path.join("dir", "sub"))).toBeDefined();
		expect(find("unlink", path.join("dir", "a"))).toEqual([
			"unlink",
			path.join("dir", "a"),
			null,
		]);
		expect(find("unlink-dir", path.join("dir", "sub"))).toEqual([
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
		await tick(1000);
		wp.close();
		expect(events).toEqual(
			expect.arrayContaining([
				`add-dir ${path.join("dir", "a")}`,
				`add ${path.join("dir", "a", "file")}`,
				`add-dir ${path.join("dir", "a", "b")}`,
				`add ${path.join("dir", "a", "b", "deep")}`,
			]),
		);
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
		await tick(1000);
		wp.close();
		expect(events).toEqual(
			expect.arrayContaining([
				`add-dir ${path.join("dir", "moved")}`,
				`add ${path.join("dir", "moved", "old")}`,
			]),
		);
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
		await tick(300);
		testHelper.file("a");
		await tick(300);
		wp.close();
		expect(kinds[0]).toBe("add");
		expect(kinds).toContain("change");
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
		expect(entries.get(path.join(fixtures, "a"))).toBeTruthy();
		expect(entries.get(path.join(fixtures, "dir", "sub", "deep"))).toBeTruthy();
		await tick(100);
		expect(readyCount).toBe(1);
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
		expect(readyCount).toBe(1);
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await tick(300);
		expect(readyCount).toBe(2);
		wp.close();
	});

	it("emits ready for missing paths", async () => {
		const wp = new Watchpack({});
		wp.watch({
			missing: [path.join(fixtures, "nope")],
			directories: [path.join(fixtures, "missing-dir")],
		});
		await ready(wp);
		expect(wp.getTimeInfoEntries().get(path.join(fixtures, "nope"))).toBeNull();
		wp.close();
	});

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
		expect(readyCount).toBe(0);
		wp.close();
	});

	if (symlinksSupported) {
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
			expect(
				wp.getTimeInfoEntries().get(path.join(fixtures, "p", "link", "deep")),
			).toBeTruthy();
			wp.close();
		});
	}
});
