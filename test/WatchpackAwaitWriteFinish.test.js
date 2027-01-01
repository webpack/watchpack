"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const gracefulFs = require("graceful-fs");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

const IS_OSX = require("os").platform() === "darwin";

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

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

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves once a change is held back
 */
const writeHeld = async (wp) => {
	const end = Date.now() + 10000;
	for (;;) {
		const pending = /** @type {{ _pendingWrites?: Map<string, unknown> }} */ (
			/** @type {unknown} */ (wp)
		)._pendingWrites;
		if (pending !== undefined && pending.size > 0) return;
		if (Date.now() > end) throw new Error("timed out");
		await sleep(10);
	}
};

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves on the next "change" event
 */
const nextChange = (wp) =>
	new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("timed out")), 10000);
		wp.once("change", () => {
			clearTimeout(timer);
			resolve(undefined);
		});
	});

const options = {
	aggregateTimeout: 50,
	awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 50 },
};

/** @type {InstanceType<typeof Watchpack>[]} */
let created = [];

/**
 * Creates a Watchpack that is closed after the test, also when it fails.
 * @param {import("../lib").WatchOptions} watchOptions options
 * @returns {InstanceType<typeof Watchpack>} the watchpack
 */
const create = (watchOptions) => {
	const wp = new Watchpack(watchOptions);
	created.push(wp);
	return wp;
};

/**
 * macOS reports the events of files a test just created also after
 * watching starts: waits for them before a test records events.
 * @returns {Promise<void>} resolves once the events are over
 */
const settle = () => sleep(IS_OSX ? 1000 : 0);

describe("awaitWriteFinish", () => {
	beforeEach((done) => {
		created = [];
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		testHelper.after(done);
	});

	it("reports a file once it is written completely", async () => {
		testHelper.dir("dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		await settle();
		const events = record(wp);

		const lastWrite = await writeSlowly(
			path.join(fixtures, "dir", "a"),
			5,
			100,
		);
		await sleep(800);

		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			[`add ${path.join("dir", "a")}`],
		);
		assert.ok(events[0].time >= lastWrite + 300);
		wp.close();
	});

	it("reports a change to a watched file once it is written completely", async () => {
		testHelper.file("a");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "a")]);
		await isReady;
		await settle();
		await sleep(100);
		const events = record(wp);

		const lastWrite = await writeSlowly(path.join(fixtures, "a"), 5, 100);
		await sleep(800);

		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			["change a"],
		);
		assert.ok(events[0].time >= lastWrite + 300);
		wp.close();
	});

	it("reports nothing for a file removed before it was written completely", async () => {
		testHelper.dir("dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		await settle();
		const events = record(wp);

		await writeSlowly(path.join(fixtures, "dir", "a"), 2, 100);
		testHelper.remove(path.join("dir", "a"));
		await sleep(800);

		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("reports a file removed and written again slowly as one change with atomic", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const wp = create({ ...options, atomic: 500 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		await settle();
		// events of the file just written may come late on some systems
		await sleep(1000);
		const events = record(wp);
		/** @type {string[]} */
		const removals = [];
		wp.on("remove", (file) => removals.push(path.relative(fixtures, file)));

		testHelper.remove(path.join("dir", "a"));
		const lastWrite = await writeSlowly(
			path.join(fixtures, "dir", "a"),
			3,
			100,
		);
		await sleep(1000);

		assert.deepStrictEqual(removals, []);
		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			[`change ${path.join("dir", "a")}`],
		);
		assert.ok(events[0].time >= lastWrite + 300);
		wp.close();
	});

	it("keeps a held change when paused", async () => {
		testHelper.dir("dir");
		const wp = create({
			aggregateTimeout: 50,
			awaitWriteFinish: true,
		});
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		await settle();
		const events = record(wp);

		testHelper.file(path.join("dir", "a"));
		await sleep(500);
		assert.deepStrictEqual(events, []);
		wp.pause();

		assert.deepStrictEqual(events, []);
		const { changes, removals } = wp.getAggregated();
		assert.deepStrictEqual([...changes], [path.join(fixtures, "dir")]);
		assert.strictEqual(removals.size, 0);
		wp.close();
	});

	it("drops a held change when its watched directory is removed", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);
		/** @type {[Set<string>, Set<string>][]} */
		const seen = [];
		wp.on("aggregated", (changes, removals) => seen.push([changes, removals]));

		testHelper.file(path.join("dir", "a"));
		await writeHeld(wp);
		testHelper.remove("dir");
		await sleep(1000);

		assert.deepStrictEqual(
			events.filter(({ kind }) => kind === "add"),
			[],
		);
		const [changes, removals] = seen[seen.length - 1];
		assert.strictEqual(changes.has(dir), false);
		assert.strictEqual(removals.has(dir), true);
		wp.close();
	});

	it("drops a held change of a path that is not watched anymore", async () => {
		testHelper.dir("dir");
		testHelper.dir("other");
		testHelper.file("b");
		const wp = create(options);
		let isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		await settle();
		const events = record(wp);

		testHelper.file(path.join("dir", "a"));
		await writeHeld(wp);
		isReady = ready(wp);
		wp.watch({
			files: [path.join(fixtures, "b")],
			directories: [path.join(fixtures, "other")],
		});
		await isReady;
		await settle();
		await sleep(800);

		assert.deepStrictEqual(events, []);
		assert.strictEqual(wp.getAggregated().changes.size, 0);
		wp.close();
	});

	it("reports a held change at once when the file cannot be checked", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);
		const lstat = spyOn(
			/** @type {Record<string, (...args: unknown[]) => unknown>} */ (
				/** @type {unknown} */ (gracefulFs)
			),
			"lstat",
		).mockImplementationOnce((file, callback) => {
			const err = /** @type {NodeJS.ErrnoException} */ (new Error("EACCES"));
			err.code = "EACCES";
			process.nextTick(/** @type {(err: Error) => void} */ (callback), err);
		});

		wp._onChange(dir, Date.now(), path.join(dir, "a"), "change", "change");
		await sleep(50);
		lstat.mockRestore();

		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			[`change ${path.join("dir", "a")}`],
		);
		wp.close();
	});

	it("drops a held change of a file that stays gone", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		// pollInterval defaults to 100
		const wp = create({
			aggregateTimeout: 50,
			awaitWriteFinish: { stabilityThreshold: 200 },
		});
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);

		// e.g. its removal event got lost
		wp._onChange(dir, Date.now(), path.join(dir, "gone"), "change", "add");
		await sleep(700);

		assert.deepStrictEqual(events, []);
		assert.strictEqual(
			/** @type {{ _pendingWrites: Map<string, unknown> }} */ (
				/** @type {unknown} */ (wp)
			)._pendingWrites.size,
			0,
		);
		wp.close();
	});

	it("reports nothing for a file that is added and removed while held", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const file = path.join(dir, "a");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);

		wp._onChange(dir, Date.now(), file, "rename", "add");
		wp._onChange(dir, Date.now(), file, "rename", "unlink");
		await sleep(800);

		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("drops a held change when its watched directory is reported removed", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);

		wp._onChange(dir, Date.now(), path.join(dir, "a"), "change", "change");
		wp._onRemove(dir, dir, "change");
		await sleep(800);

		assert.deepStrictEqual(events, []);
		wp.close();
	});

	it("keeps zero timing settings", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const wp = create({
			aggregateTimeout: 50,
			awaitWriteFinish: { stabilityThreshold: 0, pollInterval: 0 },
		});
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);
		assert.deepStrictEqual(
			/** @type {{ _awaitWriteFinish: unknown }} */ (
				/** @type {unknown} */ (wp)
			)._awaitWriteFinish,
			{ stabilityThreshold: 0, pollInterval: 0 },
		);

		const changed = nextChange(wp);
		wp._onChange(dir, Date.now(), path.join(dir, "a"), "change", "change");
		await changed;

		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			[`change ${path.join("dir", "a")}`],
		);
		wp.close();
	});

	it("does not report a write that changed while it was checked", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const file = path.join(dir, "a");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);
		const fsWithLstat =
			/** @type {Record<string, (...args: unknown[]) => unknown>} */ (
				/** @type {unknown} */ (gracefulFs)
			);
		const realLstat = fsWithLstat.lstat;
		let lateWrite = 0;
		const lstat = spyOn(fsWithLstat, "lstat").mockImplementation(
			(target, callback) => {
				realLstat(target, (/** @type {unknown[]} */ ...args) => {
					// written again after the check read it: what it read is outdated
					const [pending] =
						/** @type {{ _pendingWrites: Map<string, { since: number }> }} */ (
							/** @type {unknown} */ (wp)
						)._pendingWrites.values();
					// just when the held write would be reported
					if (
						lateWrite === 0 &&
						pending !== undefined &&
						Date.now() - pending.since >= 400
					) {
						fs.appendFileSync(file, "more\n");
						lateWrite = Date.now();
						wp._onChange(dir, lateWrite, file, "change", "change");
					}
					/** @type {(...args: unknown[]) => void} */ (callback)(...args);
				});
			},
		);

		wp._onChange(dir, Date.now(), file, "change", "change");
		await new Promise((resolve) => {
			wp.once("change", resolve);
		});
		lstat.mockRestore();

		assert.ok(lateWrite > 0);
		assert.strictEqual(events.length, 1);
		assert.ok(events[0].time - lateWrite >= 350);
		wp.close();
	});

	it("reports a dangling symlink that is not followed", async () => {
		testHelper.dir("dir");
		const dir = path.join(fixtures, "dir");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const events = record(wp);

		const changed = nextChange(wp);
		testHelper.symlinkFile(path.join("dir", "link"), "missing");
		await changed;

		assert.deepStrictEqual(
			events.map(({ kind, file }) => `${kind} ${file}`),
			[`add ${path.join("dir", "link")}`],
		);
		wp.close();
	});

	it("reports the time of the newest write it saw", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const file = path.join(dir, "a");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		/** @type {number[]} */
		const times = [];
		wp.on("change", (changed, mtime) => times.push(mtime));

		const changed = nextChange(wp);
		// e.g. a poll noticed an earlier write
		wp._onChange(dir, 1000, file, "change", "change");
		await changed;

		assert.deepStrictEqual(times, [fs.statSync(file).mtimeMs]);
		wp.close();
	});

	it("keeps a held change of a file that came back when paused", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const dir = path.join(fixtures, "dir");
		const file = path.join(dir, "a");
		const wp = create(options);
		const isReady = ready(wp);
		wp.watch([dir]);
		await isReady;
		await settle();
		const lstat = spyOn(
			/** @type {Record<string, (...args: unknown[]) => unknown>} */ (
				/** @type {unknown} */ (gracefulFs)
			),
			"lstat",
		).mockImplementationOnce((target, callback) => {
			const err = /** @type {NodeJS.ErrnoException} */ (new Error("ENOENT"));
			err.code = "ENOENT";
			process.nextTick(/** @type {(err: Error) => void} */ (callback), err);
		});
		const pendingWrites =
			/** @type {{ _pendingWrites?: Map<string, { gone: boolean }> }} */ (
				/** @type {unknown} */ (wp)
			);

		wp._onChange(dir, Date.now(), file, "change", "change");
		// the check saw it gone, e.g. while an editor replaced it
		const end = Date.now() + 10000;
		while (
			[...(pendingWrites._pendingWrites || new Map()).values()].every(
				(pending) => !pending.gone,
			)
		) {
			if (Date.now() > end) throw new Error("timed out");
			await sleep(5);
		}
		lstat.mockRestore();
		// back before its removal was noticed
		wp._onChange(dir, Date.now(), file, "change", "change");
		wp.pause();

		assert.deepStrictEqual([...wp.getAggregated().changes], [dir]);
		wp.close();
	});

	it("closes without held changes", () => {
		const wp = create({ awaitWriteFinish: true });
		wp.close();

		assert.strictEqual(wp.getAggregated().changes.size, 0);
	});
});
