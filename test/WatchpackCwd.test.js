"use strict";

const fs = require("fs");
const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	fs.symlinkSync("helpers", fixtures, "dir");
	fs.unlinkSync(fixtures);
	symlinksSupported = true;
} catch (_err) {
	// symlinks not supported in this environment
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
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<[Set<string>, Set<string>]>} resolves with the next aggregated changes and removals
 */
const aggregated = (wp) =>
	new Promise((resolve) => {
		wp.once("aggregated", (changes, removals) => resolve([changes, removals]));
	});

/** @type {InstanceType<typeof Watchpack>[]} */
let created = [];
let settled = false;

/**
 * Creates a watchpack that is closed after the test also when the test
 * fails. Before the first one of a test it waits a moment, so events of
 * files the test just created (macOS reports them after watching starts)
 * are not taken for changes.
 * @param {import("../lib").WatchOptions} options options
 * @returns {Promise<InstanceType<typeof Watchpack>>} the watchpack
 */
const watchpack = async (options) => {
	if (!settled) {
		settled = true;
		await new Promise((resolve) => {
			setTimeout(resolve, 1000);
		});
	}
	const wp = new Watchpack(options);
	created.push(wp);
	return wp;
};

describe("cwd", () => {
	beforeEach((done) => {
		created = [];
		settled = false;
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		testHelper.after(done);
	});

	it("resolves relative paths in it and reports paths relative to it", async () => {
		testHelper.dir("dir");
		const wp = await watchpack({ aggregateTimeout: 50, cwd: fixtures });
		/** @type {string[]} */
		const changes = [];
		wp.on("change", (file) => changes.push(file));
		const isReady = ready(wp);
		wp.watch({ directories: ["dir"] });
		await isReady;

		const done = aggregated(wp);
		testHelper.file(path.join("dir", "a"));
		const [changed, removed] = await done;

		expect(changes).toContain(path.join("dir", "a"));
		expect([...changed]).toEqual(["dir"]);
		expect(removed.size).toBe(0);
		wp.close();
	});

	it("resolves plain paths in it", async () => {
		testHelper.file("a");
		const wp = await watchpack({ aggregateTimeout: 50, cwd: fixtures });
		/** @type {string[]} */
		const removes = [];
		wp.on("remove", (file) => removes.push(file));
		const isReady = ready(wp);
		wp.watch("a");
		await isReady;

		const done = aggregated(wp);
		testHelper.remove("a");
		const [changed, removed] = await done;

		expect(removes).toEqual(["a"]);
		expect(changed.size).toBe(0);
		expect([...removed]).toEqual(["a"]);
		wp.close();
	});

	it("reports absolute paths passed to watch() relative to it", async () => {
		testHelper.dir("dir");
		const wp = await watchpack({
			aggregateTimeout: 50,
			// relative to the process working directory
			cwd: path.relative(process.cwd(), fixtures),
		});
		/** @type {string[]} */
		const changes = [];
		wp.on("change", (file) => changes.push(file));
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;

		const done = aggregated(wp);
		testHelper.file(path.join("dir", "a"));
		const [changed] = await done;

		expect(changes).toContain(path.join("dir", "a"));
		expect([...changed]).toEqual(["dir"]);
		wp.close();
	});

	it("watches an absolute path as it was given", async () => {
		testHelper.dir("dir");
		testHelper.file("a");
		// through a symlink, ".." would lead somewhere else than resolving it
		const file = `${path.join(fixtures, "dir")}${path.sep}..${path.sep}a`;
		const wp = await watchpack({ aggregateTimeout: 50, cwd: fixtures });
		const isReady = ready(wp);
		wp.watch({ files: [file, "b"] });
		await isReady;

		expect([...wp.fileWatchers.keys()].sort()).toEqual(
			[file, path.join(fixtures, "b")].sort(),
		);
		wp.close();
	});

	it('reports a path with ".." after a symlink by the file it watches', async () => {
		// skipped where symlinks cannot be made
		if (!symlinksSupported) return;
		testHelper.dir("project");
		testHelper.dir("elsewhere");
		testHelper.dir(path.join("elsewhere", "child"));
		testHelper.file(path.join("elsewhere", "a"));
		testHelper.symlinkDir(
			path.join("project", "link"),
			path.join(fixtures, "elsewhere", "child"),
		);
		const project = path.join(fixtures, "project");
		// "link/.." is "elsewhere", not "project": "a" would name another file
		const reported = ["link", "..", "a"].join(path.sep);
		const wp = await watchpack({
			aggregateTimeout: 50,
			cwd: project,
			followSymlinks: true,
		});
		const isReady = ready(wp);
		wp.watch({ files: [`${project}${path.sep}${reported}`] });
		await isReady;

		/** @type {string[]} */
		const changed = [];
		wp.on("change", (item) => changed.push(item));
		const done = aggregated(wp);
		testHelper.file(path.join("elsewhere", "a"));
		const [changes] = await done;

		expect(changed).toEqual([reported]);
		expect([...changes]).toEqual([reported]);
		wp.close();
	});

	it("reports a path with redundant separators relative to it", async () => {
		const wp = await watchpack({ aggregateTimeout: 50, cwd: fixtures });
		/** @type {string[]} */
		const removed = [];
		wp.on("remove", (item) => removed.push(item));
		const isReady = ready(wp);
		// missing, so reported removed as it was given
		wp.watch({ files: [`${fixtures}${path.sep}${path.sep}missing`] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 100);
		});

		expect(removed).toEqual(["missing"]);
		wp.close();
	});

	it("keeps a UNC root and ignores drive letter case when reporting a path with '..' relative to it", () => {
		/** @type {typeof Watchpack | undefined} */
		let Win32Watchpack;
		jest.isolateModules(() => {
			jest.doMock("path", () => jest.requireActual("path").win32);
			Win32Watchpack = require("../lib");
		});
		if (Win32Watchpack === undefined) throw new Error("not loaded");
		jest.dontMock("path");
		const wp = new Win32Watchpack({ cwd: "\\\\server\\share\\project" });
		const relative = /** @type {{ _relative: (file: string) => string }} */ (
			/** @type {unknown} */ (wp)
		)._relative.bind(wp);

		expect(relative("\\\\server\\share\\project\\child\\..\\missing")).toBe(
			"child\\..\\missing",
		);
		expect(relative("//server/share/project/child/../missing")).toBe(
			"child\\..\\missing",
		);
		expect(relative("C:/project/src/a")).toBe("C:\\project\\src\\a");
		const onDrive = new Win32Watchpack({ cwd: "C:\\project" });
		expect(
			/** @type {{ _relative: (file: string) => string }} */ (
				/** @type {unknown} */ (onDrive)
			)._relative("c:\\project\\child\\..\\missing"),
		).toBe("child\\..\\missing");
		onDrive.close();
		wp.close();
	});

	it("reports the aggregated changes relative to it when paused", async () => {
		testHelper.dir("dir");
		const wp = await watchpack({ aggregateTimeout: 1000, cwd: fixtures });
		const isReady = ready(wp);
		wp.watch({ directories: ["dir"] });
		await isReady;

		const changed = new Promise((resolve) => {
			wp.once("change", resolve);
		});
		testHelper.file(path.join("dir", "a"));
		await changed;
		wp.pause();

		const { changes, removals } = wp.getAggregated();
		expect([...changes]).toEqual(["dir"]);
		expect(removals.size).toBe(0);
		wp.close();
	});
});
