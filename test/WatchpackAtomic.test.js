"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { isDeepStrictEqual } = require("util");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-atomic");
	fs.symlinkSync(__filename, probe, "file");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

setDefaultTimeout(20000);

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
		await sleep(1000);
	}
	const wp = new Watchpack(options);
	created.push(wp);
	return wp;
};

describe("atomic", () => {
	beforeEach((done) => {
		created = [];
		settled = false;
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		testHelper.after(done);
	});

	it("reports a file removed and written again in a directory as changed", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const file = path.join(fixtures, "dir", "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove(path.join("dir", "a"));
		await removalHeld(wp);
		testHelper.file(path.join("dir", "a"));
		const [changes, removals] = await done;

		assert.ok(
			seen.changes
				.map((args) => [args[0], args[3]])
				.some((item) => isDeepStrictEqual(item, [file, "change"])),
		);
		assert.ok(!seen.changes.map((args) => args[3]).includes("unlink"));
		assert.ok(!seen.changes.map((args) => args[3]).includes("add"));
		assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
		assert.strictEqual(removals.size, 0);
		wp.close();
	});

	it("passes the stats of a file removed and written again with alwaysStat", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const file = path.join(fixtures, "dir", "a");
		const wp = await watchpack({
			aggregateTimeout: 50,
			atomic: 3000,
			alwaysStat: true,
		});
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove(path.join("dir", "a"));
		await removalHeld(wp);
		testHelper.file(path.join("dir", "a"));
		await done;

		const changed = seen.changes.find(
			(args) => args[0] === file && args[3] === "change",
		);
		assert.strictEqual(
			/** @type {import("fs").Stats} */ (
				/** @type {unknown[]} */ (changed)[4]
			).isFile(),
			true,
		);
		wp.close();
	});

	describe("held removals", () => {
		/**
		 * @typedef {object} Holding
		 * @property {Map<string, Map<string, unknown>> | undefined} _heldRemovals held removals by item
		 * @property {(item: string, file: string, report: () => void) => boolean} _holdRemoval holds a removal
		 * @property {(item: string, file: string) => unknown} _takeRemoval takes a held removal
		 */

		/**
		 * @param {InstanceType<typeof Watchpack>} wp watchpack
		 * @returns {Holding} its held removals
		 */
		const holding = (wp) =>
			/** @type {Holding} */ (/** @type {unknown} */ (wp));

		it("reports a removal held twice for a file once", async () => {
			const dir = path.join(fixtures, "dir");
			const file = path.join(dir, "a");
			const wp = await watchpack({ aggregateTimeout: 50, atomic: 50 });
			let reported = 0;
			const report = () => {
				reported++;
			};
			assert.strictEqual(holding(wp)._holdRemoval(dir, file, report), true);
			assert.strictEqual(holding(wp)._holdRemoval(dir, file, report), true);
			await waitFor(() => reported > 0);
			await sleep(100);
			assert.strictEqual(reported, 1);
			wp.close();
		});

		it("takes nothing for a file without a held removal", async () => {
			const dir = path.join(fixtures, "dir");
			const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
			holding(wp)._holdRemoval(dir, path.join(dir, "a"), () => {});
			assert.strictEqual(
				holding(wp)._takeRemoval(dir, path.join(dir, "b")),
				undefined,
			);
			const held = /** @type {Map<string, Map<string, unknown>>} */ (
				holding(wp)._heldRemovals
			).get(dir);
			assert.strictEqual(held && held.size, 1);
			wp.close();
		});

		it("keeps a held removal of a directory that is still watched", async () => {
			testHelper.dir("dir");
			const dir = path.join(fixtures, "dir");
			const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
			const isReady = ready(wp);
			wp.watch({ directories: [dir] });
			await isReady;
			holding(wp)._holdRemoval(dir, path.join(dir, "a"), () => {});
			wp.watch({ directories: [dir] });
			assert.strictEqual(
				/** @type {Map<string, Map<string, unknown>>} */ (
					holding(wp)._heldRemovals
				).has(dir),
				true,
			);
			wp.close();
		});
	});

	it("reports a watched file removed and written again as changed", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove("a");
		await removalHeld(wp);
		testHelper.file("a");
		const [changes, removals] = await done;

		assert.deepStrictEqual(seen.removes, []);
		assert.deepStrictEqual(
			seen.changes.map((args) => [args[0], args[3]]),
			[[file, "change"]],
		);
		assert.deepStrictEqual([...changes], [file]);
		assert.strictEqual(removals.size, 0);
		wp.close();
	});

	it("reports a removal once the file stayed away", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: true });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		const done = aggregated(wp);
		testHelper.remove("a");
		const [changes, removals] = await done;

		assert.deepStrictEqual(
			seen.removes.map((args) => args[0]),
			[file],
		);
		assert.strictEqual(changes.size, 0);
		assert.deepStrictEqual([...removals], [file]);
		wp.close();
	});

	it("keeps a held removal when paused", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch([file]);
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		assert.deepStrictEqual(seen.removes, []);
		wp.pause();

		assert.deepStrictEqual(seen.removes, []);
		const { changes, removals } = wp.getAggregated();
		assert.strictEqual(changes.size, 0);
		assert.deepStrictEqual([...removals], [file]);
		wp.close();
	});

	it("records a large batch of held removals when paused", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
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

		assert.strictEqual(
			/** @type {{ _heldRemovals: Map<string, unknown> }} */ (
				/** @type {unknown} */ (wp)
			)._heldRemovals.size,
			0,
		);
		assert.deepStrictEqual([...wp.getAggregated().changes], [dir]);
		wp.close();
	});

	it("reports a watched directory as removed when a file in it was removed first", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const wp = await watchpack({ aggregateTimeout: 100, atomic: 500 });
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
		assert.strictEqual(changes.has(dir), false);
		assert.strictEqual(removals.has(dir), true);
		wp.close();
	});

	it("reports the removal of a file that a directory replaced", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 500 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const seen = record(wp);

		testHelper.remove(path.join("dir", "a"));
		await removalHeld(wp);
		testHelper.dir(path.join("dir", "a"));
		await waitFor(() => seen.changes.some((args) => args[3] === "add-dir"));
		await sleep(800);

		assert.deepStrictEqual(
			seen.changes.map((args) => args[3]),
			["unlink", "add-dir"],
		);
		wp.close();
	});

	it("reports the removal of a watched file that a directory replaced", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [file] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		testHelper.dir("a");
		// well before the held removal would be reported on its own
		await waitFor(() => seen.changes.length > 0, 2000);

		assert.deepStrictEqual(
			seen.removes.map((args) => args[0]),
			[file],
		);
		assert.deepStrictEqual(
			seen.changes.map((args) => args[3]),
			["add"],
		);
		wp.close();
	});

	it("reports the removal when the add names a directory under other casing", async () => {
		testHelper.file("a");
		const file = path.join(fixtures, "a");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [file] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("a");
		await removalHeld(wp);
		// on a case-insensitive file system a directory created as "A" reaches
		// the watcher of "a" too, but `directories` only holds "A"
		const { watcher } =
			/** @type {{ watcher: import("../lib/DirectoryWatcher").WatcherInstance<import("../lib/DirectoryWatcher").FileWatcherEvents> }} */ (
				wp.fileWatchers.get(file)
			);
		watcher.emit("change", Date.now(), "rename", false, "add", true);
		await waitFor(() => seen.changes.length > 0, 2000);

		assert.deepStrictEqual(
			seen.removes.map((args) => args[0]),
			[file],
		);
		assert.deepStrictEqual(
			seen.changes.map((args) => args[3]),
			["add"],
		);
		wp.close();
	});

	it("does not hold the removal of a directory passed in files", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 3000 });
		const isReady = ready(wp);
		wp.watch({ files: [dir] });
		await isReady;
		const seen = record(wp);

		testHelper.remove("dir");
		// well before the removal of a file would be reported
		await waitFor(() => seen.removes.length > 0, 2000);

		assert.deepStrictEqual(
			seen.removes.map((args) => args[0]),
			[dir],
		);
		wp.close();
	});

	it("drops a held removal of a path that is not watched anymore", async () => {
		testHelper.file("a");
		testHelper.file("b");
		const wp = await watchpack({ aggregateTimeout: 50, atomic: 500 });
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

		assert.deepStrictEqual(seen.removes, []);
		assert.strictEqual(wp.getAggregated().removals.size, 0);
		wp.close();
	});

	if (symlinksSupported) {
		/**
		 * Points `link` at `target` in one step, as an atomic write does.
		 * @param {string} target the new target, relative to the fixtures
		 */
		const retarget = (target) => {
			const temp = path.join(fixtures, "link.tmp");
			fs.symlinkSync(path.join(fixtures, target), temp, "file");
			fs.renameSync(temp, path.join(fixtures, "link"));
		};

		it("does not report the removal of a followed symlink pointed at an existing file", async () => {
			testHelper.file("a");
			testHelper.file("b");
			testHelper.symlinkFile("link", "a");
			const link = path.join(fixtures, "link");
			const wp = await watchpack({
				aggregateTimeout: 50,
				atomic: 1000,
				followSymlinks: true,
			});
			const isReady = ready(wp);
			wp.watch({ files: [link] });
			await isReady;
			const seen = record(wp);

			testHelper.remove("a");
			await removalHeld(wp);
			retarget("b");
			await waitFor(() => seen.changes.length > 0, 2000);
			// past the delay the removal would have been reported at
			await sleep(1500);

			assert.deepStrictEqual(seen.removes, []);
			// macOS can report the rename more than once
			assert.deepStrictEqual(
				new Set(seen.changes.map((args) => args[0])),
				new Set([link]),
			);
			wp.close();
		});

		it("reports the removal of a followed symlink first when it still leads nowhere", async () => {
			testHelper.file("a");
			testHelper.symlinkFile("link", "a");
			const link = path.join(fixtures, "link");
			const wp = await watchpack({
				aggregateTimeout: 50,
				atomic: 3000,
				followSymlinks: true,
			});
			const isReady = ready(wp);
			wp.watch({ files: [link] });
			await isReady;
			/** @type {string[]} */
			const order = [];
			wp.on("change", () => order.push("change"));
			wp.on("remove", () => order.push("remove"));

			testHelper.remove("a");
			await removalHeld(wp);
			retarget("missing");
			// well before the held removal would be reported on its own
			await waitFor(() => order.includes("change"), 2000);

			assert.deepStrictEqual(order, ["remove", "change"]);
			wp.close();
		});
	}
});
