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

/**
 * @param {() => boolean} condition condition
 * @param {number=} timeout ms to wait at most
 * @returns {Promise<void>} resolves once the condition holds
 */
const waitFor = async (condition, timeout = 10000) => {
	const end = Date.now() + timeout;
	while (!condition()) {
		if (Date.now() > end) throw new Error("timed out");
		await sleep(10);
	}
};

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves once a removal is held back
 */
const removalHeld = (wp) =>
	waitFor(() => {
		const held = /** @type {{ _heldRemovals?: Map<string, unknown> }} */ (
			/** @type {unknown} */ (wp)
		)._heldRemovals;
		return held !== undefined && held.size > 0;
	});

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
		await removalHeld(wp);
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
		await removalHeld(wp);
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
		await removalHeld(wp);
		expect(seen.removes).toEqual([]);
		wp.pause();

		expect(seen.removes).toEqual([]);
		const { changes, removals } = wp.getAggregated();
		expect(changes.size).toBe(0);
		expect([...removals]).toEqual([file]);
		wp.close();
	});

	it("records a large batch of held removals when paused", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;

		// more than a call can take as arguments
		for (let i = 0; i < 200000; i++) {
			wp._onChange(
				dir,
				Date.now(),
				path.join(dir, `f${i}`),
				"rename",
				"unlink",
			);
		}
		wp.pause();

		expect(
			/** @type {{ _heldRemovals: Map<string, unknown> }} */ (
				/** @type {unknown} */ (wp)
			)._heldRemovals.size,
		).toBe(0);
		expect([...wp.getAggregated().changes]).toEqual([dir]);
		wp.close();
	});

	it("reports a watched directory as removed when a file in it was removed first", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const wp = new Watchpack({ aggregateTimeout: 100, atomic: 500 });
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		/** @type {[Set<string>, Set<string>][]} */
		const seen = [];
		wp.on("aggregated", (changes, removals) => seen.push([changes, removals]));

		testHelper.remove("dir");
		await waitFor(() => seen.some(([, removals]) => removals.has(dir)));
		// longer than the delay: a removal still held would come now
		await sleep(800);

		const [changes, removals] = seen[seen.length - 1];
		expect(changes.has(dir)).toBe(false);
		expect(removals.has(dir)).toBe(true);
		wp.close();
	});

	it("reports the removal of a file that a directory replaced", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 500 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const seen = record(wp);

		testHelper.remove(path.join("dir", "a"));
		await removalHeld(wp);
		testHelper.dir(path.join("dir", "a"));
		await waitFor(() => seen.changes.some((args) => args[3] === "add-dir"));
		await sleep(800);

		expect(seen.changes.map((args) => args[3])).toEqual(["unlink", "add-dir"]);
		wp.close();
	});

	it("reports the removal of a watched file that a directory replaced", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [file] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		testHelper.dir("a");
		// well before the held removal would be reported on its own
		await waitFor(() => seen.changes.length > 0, 2000);

		expect(seen.removes.map((args) => args[0])).toEqual([file]);
		expect(seen.changes.map((args) => args[3])).toEqual(["add"]);
		wp.close();
	});

	it("reports the removal when the add names a directory under other casing", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [file] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		// on a case-insensitive file system a directory created as "A" reaches
		// the watcher of "a" too, but `directories` only holds "A"
		const { watcher } =
			/** @type {{ watcher: import("../lib/DirectoryWatcher").Watcher<import("../lib/DirectoryWatcher").FileWatcherEvents> }} */ (
				wp.fileWatchers.get(file)
			);
		watcher.emit("change", Date.now(), "rename", false, "add", true);
		await waitFor(() => seen.changes.length > 0, 2000);

		expect(seen.removes.map((args) => args[0])).toEqual([file]);
		expect(seen.changes.map((args) => args[3])).toEqual(["add"]);
		wp.close();
	});

	it("does not hold the removal of a directory passed in files", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [dir] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("dir");
		// well before the removal of a file would be reported
		await waitFor(() => seen.removes.length > 0, 2000);

		expect(seen.removes.map((args) => args[0])).toEqual([dir]);
		wp.close();
	});

	it("drops a held removal of a path that is not watched anymore", async () => {
		testHelper.file("a");
		testHelper.file("b");
		const wp = new Watchpack({ aggregateTimeout: 50, atomic: 500 });
		let isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "a")] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		isReady = ready(wp);
		wp.watch({ files: [path.join(fixtures, "b")] });
		await isReady;
		await sleep(800);

		expect(seen.removes).toEqual([]);
		expect(wp.getAggregated().removals.size).toBe(0);
		wp.close();
	});
});
