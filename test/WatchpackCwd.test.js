"use strict";

const path = require("path");
const Watchpack = require("../lib");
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
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<[Set<string>, Set<string>]>} resolves with the next aggregated changes and removals
 */
const aggregated = (wp) =>
	new Promise((resolve) => {
		wp.once("aggregated", (changes, removals) => resolve([changes, removals]));
	});

describe("cwd", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("resolves relative paths in it and reports paths relative to it", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 50, cwd: fixtures });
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
		const wp = new Watchpack({ aggregateTimeout: 50, cwd: fixtures });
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
		const wp = new Watchpack({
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
		const wp = new Watchpack({ aggregateTimeout: 50, cwd: fixtures });
		const isReady = ready(wp);
		wp.watch({ files: [file, "b"] });
		await isReady;

		expect([...wp.fileWatchers.keys()].sort()).toEqual(
			[file, path.join(fixtures, "b")].sort(),
		);
		wp.close();
	});

	it("reports the aggregated changes relative to it when paused", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({ aggregateTimeout: 1000, cwd: fixtures });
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
