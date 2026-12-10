"use strict";

const fs = require("fs");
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
 * @returns {{ kind: string, file: string, time: number }[]} the change events seen from now on
 */
const record = (wp) => {
	/** @type {{ kind: string, file: string, time: number }[]} */
	const events = [];
	wp.on("change", (file, mtime, type, kind) => {
		events.push({
			kind,
			file: path.relative(fixtures, file),
			time: Date.now(),
		});
	});
	return events;
};

/**
 * Writes a file in several parts, with a pause after each.
 * @param {string} file file
 * @param {number} parts number of parts
 * @param {number} pause ms between parts
 * @returns {Promise<number>} the time of the last write
 */
const writeSlowly = async (file, parts, pause) => {
	let last = 0;
	for (let i = 0; i < parts; i++) {
		fs.appendFileSync(file, `part ${i}\n`);
		last = Date.now();
		await sleep(pause);
	}
	return last;
};

const options = {
	aggregateTimeout: 50,
	awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 50 },
};

describe("awaitWriteFinish", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("reports a file once it is written completely", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const events = record(wp);

		const lastWrite = await writeSlowly(
			path.join(fixtures, "dir", "a"),
			5,
			100,
		);
		await sleep(800);

		expect(events.map(({ kind, file }) => `${kind} ${file}`)).toEqual([
			`add ${path.join("dir", "a")}`,
		]);
		expect(events[0].time).toBeGreaterThanOrEqual(lastWrite + 300);
		wp.close();
	});

	it("reports a change to a watched file once it is written completely", async () => {
		testHelper.file("a");
		const wp = new Watchpack(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "a")]);
		await isReady;
		await sleep(100);
		const events = record(wp);

		const lastWrite = await writeSlowly(path.join(fixtures, "a"), 5, 100);
		await sleep(800);

		expect(events.map(({ kind, file }) => `${kind} ${file}`)).toEqual([
			"change a",
		]);
		expect(events[0].time).toBeGreaterThanOrEqual(lastWrite + 300);
		wp.close();
	});

	it("reports nothing for a file removed before it was written completely", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const events = record(wp);

		await writeSlowly(path.join(fixtures, "dir", "a"), 2, 100);
		testHelper.remove(path.join("dir", "a"));
		await sleep(800);

		expect(events).toEqual([]);
		wp.close();
	});

	it("keeps a held change when paused", async () => {
		testHelper.dir("dir");
		const wp = new Watchpack({
			aggregateTimeout: 50,
			awaitWriteFinish: true,
		});
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const events = record(wp);

		testHelper.file(path.join("dir", "a"));
		await sleep(500);
		expect(events).toEqual([]);
		wp.pause();

		expect(events).toEqual([]);
		const { changes, removals } = wp.getAggregated();
		expect([...changes]).toEqual([path.join(fixtures, "dir")]);
		expect(removals.size).toBe(0);
		wp.close();
	});
});
