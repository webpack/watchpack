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
});
