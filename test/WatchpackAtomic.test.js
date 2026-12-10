"use strict";

const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

/**
 * @param {number} ms milliseconds
 * @returns {Promise<void>} resolves after that time
 */
const sleep = (ms) =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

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

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {{ changes: unknown[][], removes: unknown[][] }} the events seen from now on
 */
const record = (wp) => {
	/** @type {unknown[][]} */
	const changes = [];
	/** @type {unknown[][]} */
	const removes = [];
	wp.on("change", (...args) => changes.push(args));
	wp.on("remove", (...args) => removes.push(args));
	return { changes, removes };
};

// long enough for the removal to be seen, in polling mode too
const GAP = 600;

describe("atomic", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("reports a file removed and written again in a directory as changed", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const file = path.join(fixtures, "dir", "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove(path.join("dir", "a"));
		await sleep(GAP);
		testHelper.file(path.join("dir", "a"));
		const [changes, removals] = await done;

		expect(seen.changes.map((args) => [args[0], args[3]])).toContainEqual([
			file,
			"change",
		]);
		expect(seen.changes.map((args) => args[3])).not.toContain("unlink");
		expect(seen.changes.map((args) => args[3])).not.toContain("add");
		expect([...changes]).toEqual([path.join(fixtures, "dir")]);
		expect(removals.size).toBe(0);
		wp.close();
	});

	it("reports a watched file removed and written again as changed", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove("a");
		await sleep(GAP);
		testHelper.file("a");
		const [changes, removals] = await done;

		expect(seen.removes).toEqual([]);
		expect(seen.changes.map((args) => [args[0], args[3]])).toEqual([
			[file, "change"],
		]);
		expect([...changes]).toEqual([file]);
		expect(removals.size).toBe(0);
		wp.close();
	});

	it("reports a removal once the file stayed away", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: true });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove("a");
		const [changes, removals] = await done;

		expect(seen.removes.map((args) => args[0])).toEqual([file]);
		expect(changes.size).toBe(0);
		expect([...removals]).toEqual([file]);
		wp.close();
	});

	it("keeps a held removal when paused", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await sleep(GAP);
		expect(seen.removes).toEqual([]);
		wp.pause();

		expect(seen.removes).toEqual([]);
		const { changes, removals } = wp.getAggregated();
		expect(changes.size).toBe(0);
		expect([...removals]).toEqual([file]);
		wp.close();
	});
});
