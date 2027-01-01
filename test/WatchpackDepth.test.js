"use strict";

const assert = require("assert");
const path = require("path");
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

const IS_OSX = require("os").platform() === "darwin";

const testHelper = new TestHelper(fixtures);

setDefaultTimeout(20000);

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
 * @returns {string[]} "kind path" of each change event, paths relative to the fixtures
 */
const record = (wp) => {
	/** @type {string[]} */
	const events = [];
	wp.on("change", (file, mtime, type, kind) => {
		events.push(`${kind} ${path.relative(fixtures, file)}`);
	});
	return events;
};

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @param {string} file path relative to the fixtures
 * @returns {Promise<void>} resolves on a change event for that path
 */
const changeOf = (wp, file) =>
	new Promise((resolve) => {
		/**
		 * @param {string} changed changed path
		 */
		const listener = (changed) => {
			if (changed !== path.join(fixtures, file)) return;
			wp.removeListener("change", listener);
			resolve(undefined);
		};
		wp.on("change", listener);
	});

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @param {string} directory directory relative to the fixtures
 * @param {string} name name of a file in it
 * @param {number} since time
 * @returns {Promise<void>} resolves once the directory watcher saw the file change since that time
 */
const noticed = async (wp, directory, name, since) => {
	const directoryWatcher =
		/** @type {{ files: Map<string, { safeTime: number }> }} */ (
			wp.watcherManager.directoryWatchers.get(path.join(fixtures, directory))
		);
	const file = path.join(fixtures, directory, name);
	const end = Date.now() + 10000;
	for (;;) {
		const entry = directoryWatcher.files.get(file);
		if (entry !== undefined && entry.safeTime >= since) return;
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((resolve) => {
			setTimeout(resolve, 10);
		});
	}
};

/** @type {InstanceType<typeof Watchpack>[]} */
let created = [];

/**
 * Creates a watchpack that is closed after the test, also when the test
 * fails, so that it leaves no watchers to the next tests.
 * @param {import("../lib").WatchOptions} options options
 * @returns {InstanceType<typeof Watchpack>} the watchpack
 */
const create = (options) => {
	const wp = new Watchpack(options);
	created.push(wp);
	return wp;
};

/**
 * macOS reports the events of files a test just created also after
 * watching starts: waits for them before a test that counts events.
 * @returns {Promise<void>} resolves once the events are over
 */
const settle = () =>
	new Promise((resolve) => {
		setTimeout(resolve, IS_OSX ? 1000 : 0);
	});

describe("depth", () => {
	beforeEach((done) => {
		created = [];
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		testHelper.after(done);
	});

	/**
	 * @param {InstanceType<typeof Watchpack>} wp watchpack
	 * @returns {string[]} the watched directories, relative to the fixtures
	 */
	const watchedDirectories = (wp) =>
		[...wp.watcherManager.directoryWatchers.keys()]
			.map((directory) => path.relative(fixtures, directory))
			.filter((directory) => directory && !directory.startsWith(".."))
			.sort();

	it("does not watch subdirectories below the depth", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "deep"));
		testHelper.dir(path.join("dir", "sub", "deep", "deeper"));
		for (const [depth, expected] of [
			[0, ["dir"]],
			[1, ["dir", path.join("dir", "sub")]],
			[2, ["dir", path.join("dir", "sub"), path.join("dir", "sub", "deep")]],
		]) {
			const wp = create({
				aggregateTimeout: 50,
				depth: /** @type {number} */ (depth),
			});
			const isReady = ready(wp);
			wp.watch({ directories: [path.join(fixtures, "dir")] });
			await isReady;
			assert.deepStrictEqual(watchedDirectories(wp), expected);
			wp.close();
		}
	});

	it("leaves the entries below the depth out of the time info", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "deep"));
		const dir = path.join(fixtures, "dir");
		const wp = create({ aggregateTimeout: 50, depth: 0 });
		const isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		const a = path.join(dir, "a");
		const deep = path.join(dir, "sub", "deep");
		try {
			const times = wp.getTimes();
			assert.notStrictEqual(times[a], undefined);
			assert.strictEqual(times[deep], undefined);
			const entries = wp.getTimeInfoEntries();
			assert.strictEqual(entries.has(a), true);
			assert.strictEqual(entries.has(deep), false);
		} finally {
			wp.close();
		}
	});

	it("does not watch a subdirectory created below the depth", async () => {
		testHelper.dir("dir");
		const wp = create({ aggregateTimeout: 50, depth: 0 });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch({ directories: [path.join(fixtures, "dir")] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		const added = changeOf(wp, path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub"));
		await added;
		testHelper.file(path.join("dir", "sub", "a"));
		await new Promise((resolve) => {
			setTimeout(resolve, 500);
		});
		assert.deepStrictEqual(events, [`add-dir ${path.join("dir", "sub")}`]);
		assert.deepStrictEqual(watchedDirectories(wp), ["dir"]);
		wp.close();
	});

	it("watches deeper while a subdirectory is watched itself, and reports only what is shallow enough", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "deep"));
		const dir = path.join(fixtures, "dir");
		const sub = path.join(dir, "sub");
		const wp = create({ aggregateTimeout: 50, depth: 1 });
		let isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), [
			"dir",
			path.join("dir", "sub"),
		]);

		// one level below the subdirectory, two below the directory
		isReady = ready(wp);
		wp.watch({ directories: [dir, sub] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), [
			"dir",
			path.join("dir", "sub"),
			path.join("dir", "sub", "deep"),
		]);
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		const aggregated = new Promise((resolve) => {
			wp.once("aggregated", (changes) => resolve(changes));
		});
		testHelper.file(path.join("dir", "sub", "deep", "a"));
		assert.deepStrictEqual(await aggregated, new Set([sub]));

		isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), [
			"dir",
			path.join("dir", "sub"),
		]);
		wp.close();
	});

	it("lowers the depth of the levels below once a subdirectory is no longer watched itself", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "deep"));
		testHelper.dir(path.join("dir", "sub", "deep", "deeper"));
		const dir = path.join(fixtures, "dir");
		const sub = path.join(dir, "sub");
		const levels = [
			"dir",
			path.join("dir", "sub"),
			path.join("dir", "sub", "deep"),
		];
		const wp = create({ aggregateTimeout: 50, depth: 2 });
		let isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), levels);

		isReady = ready(wp);
		wp.watch({ directories: [dir, sub] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), [
			...levels,
			path.join("dir", "sub", "deep", "deeper"),
		]);

		isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		assert.deepStrictEqual(watchedDirectories(wp), levels);
		wp.close();
	});

	/**
	 * @param {InstanceType<typeof Watchpack>} wp watchpack
	 * @param {number} ms how long to wait
	 * @returns {Promise<Set<string> | "timeout">} the changes of the next aggregated event
	 */
	const nextAggregated = (wp, ms) =>
		new Promise((resolve) => {
			const timer = setTimeout(() => resolve("timeout"), ms);
			wp.once("aggregated", (changes) => {
				clearTimeout(timer);
				resolve(changes);
			});
		});

	/**
	 * @param {InstanceType<typeof Watchpack>} wp watchpack
	 * @param {string} item the change to wait for
	 * @param {number} ms how long to wait
	 * @returns {Promise<Set<string> | "timeout">} the changes of all aggregated events up to the first one that has the item
	 */
	const aggregatedWith = (wp, item, ms) =>
		new Promise((resolve) => {
			/** @type {NodeJS.Timeout | undefined} */
			let timer;
			/** @type {Set<string>} */
			const seen = new Set();
			/**
			 * @param {Set<string>} changes changes
			 */
			const onAggregated = (changes) => {
				// macOS can report a late change of a parent from the setup first
				for (const change of changes) seen.add(change);
				if (!changes.has(item)) return;
				clearTimeout(timer);
				wp.removeListener("aggregated", onAggregated);
				resolve(seen);
			};
			timer = setTimeout(() => {
				wp.removeListener("aggregated", onAggregated);
				resolve("timeout");
			}, ms);
			wp.on("aggregated", onAggregated);
		});

	it("watches the targets of file symlinks of a directory watched with depth 0", async () => {
		testHelper.dir("dir");
		testHelper.dir("out");
		testHelper.file(path.join("out", "target"));
		try {
			testHelper.symlinkFile(
				path.join("dir", "link"),
				path.join(fixtures, "out", "target"),
			);
		} catch (_err) {
			// no symlinks here (Windows without the privilege)
			return;
		}
		const dir = path.join(fixtures, "dir");
		const wp = create({
			aggregateTimeout: 50,
			depth: 0,
			followSymlinks: true,
		});
		const isReady = ready(wp);
		wp.watch({ directories: [dir] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		const changed = changeOf(wp, path.join("dir", "link"));
		const aggregated = nextAggregated(wp, 5000);
		testHelper.file(path.join("out", "target"));
		await changed;
		assert.deepStrictEqual(await aggregated, new Set([dir]));
		wp.close();
	});

	it("lets another link follow a symlinked directory once its link is no longer watched deep enough", async () => {
		testHelper.dir("root");
		testHelper.dir(path.join("root", "A"));
		testHelper.dir(path.join("root", "B"));
		testHelper.dir("target");
		try {
			testHelper.symlinkDir(
				path.join("root", "A", "link"),
				path.join(fixtures, "target"),
			);
			testHelper.symlinkDir(
				path.join("root", "B", "link"),
				path.join(fixtures, "target"),
			);
		} catch (_err) {
			// no symlinks here (Windows without the privilege)
			return;
		}
		const root = path.join(fixtures, "root");
		const a = path.join(root, "A");
		const b = path.join(root, "B");
		const wp = create({
			aggregateTimeout: 50,
			depth: 1,
			followSymlinks: true,
		});
		let isReady = ready(wp);
		// A follows its link, B (a level below root) does not
		wp.watch({ directories: [root, a] });
		await isReady;
		isReady = ready(wp);
		wp.watch({ directories: [root, b] });
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 500);
		});
		const aggregated = nextAggregated(wp, 5000);
		testHelper.file(path.join("target", "f"));
		assert.deepStrictEqual(await aggregated, new Set([b]));
		wp.close();
	});

	it("hands a symlinked directory over to a waiting link, also when another link gave it up and could not take it back", async () => {
		testHelper.dir("root");
		for (const name of ["A", "B", "C"]) {
			testHelper.dir(path.join("root", name));
		}
		testHelper.dir("target");
		try {
			for (const name of ["A", "B", "C"]) {
				testHelper.symlinkDir(
					path.join("root", name, "link"),
					path.join(fixtures, "target"),
				);
			}
		} catch (_err) {
			// no symlinks here (Windows without the privilege)
			return;
		}
		const root = path.join(fixtures, "root");
		const [dirA, dirB, dirC] = ["A", "B", "C"].map((name) =>
			path.join(root, name),
		);
		// one options object, so that the instances share their watchers
		const options = { aggregateTimeout: 50, depth: 1, followSymlinks: true };
		const pause = () =>
			new Promise((resolve) => {
				setTimeout(resolve, 300);
			});
		/**
		 * @param {InstanceType<typeof Watchpack>} wp watchpack
		 * @param {string[]} directories directories to watch
		 */
		const watch = async (wp, directories) => {
			const isReady = ready(wp);
			wp.watch({ directories });
			await isReady;
			await pause();
		};
		const wpA = create(options);
		const wpB = create(options);
		const wpC = create(options);
		// A follows its link, then gives it up
		await watch(wpA, [root, dirA]);
		await watch(wpA, [root]);
		// B takes it, C waits for it
		await watch(wpB, [root, dirB]);
		await watch(wpC, [root, dirC]);
		// A cannot take it back and waits, then gives up waiting
		await watch(wpA, [root, dirA]);
		await watch(wpA, [root]);
		// C, the only one waiting now, gives up waiting and waits again
		await watch(wpC, [root]);
		await watch(wpC, [root, dirC]);
		wpB.close();
		await pause();

		const aggregated = aggregatedWith(wpC, dirC, 5000);
		testHelper.file(path.join("target", "f"));
		const changes = await aggregated;
		assert.notStrictEqual(changes, "timeout");
		// the events may also carry a late change of the root from the setup
		assert.deepStrictEqual(
			[.../** @type {Set<string>} */ (changes)].filter((item) => item !== root),
			[dirC],
		);
		wpA.close();
		wpC.close();
	});

	it("reports only the entries of a watched directory with depth 0", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		await settle();
		const wp = create({ aggregateTimeout: 50, depth: 0 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const events = record(wp);
		/** @type {Set<string>[]} */
		const aggregated = [];
		wp.on("aggregated", (changes) => aggregated.push(changes));

		testHelper.file(path.join("dir", "sub", "deep"));
		const added = changeOf(wp, path.join("dir", "a"));
		// after the deeper file, so that its events came before
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});
		testHelper.file(path.join("dir", "a"));
		await added;
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});

		assert.deepStrictEqual(events, [`add ${path.join("dir", "a")}`]);
		assert.deepStrictEqual(
			aggregated.map((changes) => [...changes]),
			[[path.join(fixtures, "dir")]],
		);
		wp.close();
	});

	it("reports one level of subdirectories with depth 1", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "sub2"));
		await settle();
		const wp = create({ aggregateTimeout: 50, depth: 1 });
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		const events = record(wp);

		testHelper.file(path.join("dir", "sub", "sub2", "deep"));
		const added = changeOf(wp, path.join("dir", "sub", "a"));
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});
		testHelper.file(path.join("dir", "sub", "a"));
		await added;
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});

		assert.deepStrictEqual(events, [`add ${path.join("dir", "sub", "a")}`]);
		wp.close();
	});

	it("reports only what is shallow enough of what exists with startTime 0", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		await settle();
		const wp = create({ aggregateTimeout: 50, depth: 0 });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")], { startTime: 0 });
		await isReady;
		assert.deepStrictEqual(
			events.sort(),
			[
				"add-dir dir",
				`add ${path.join("dir", "a")}`,
				`add-dir ${path.join("dir", "sub")}`,
			].sort(),
		);
		wp.close();
	});

	it("only catches up on attach with changes shallow enough", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "deep"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "deep", "b"));
		// the same options object shares the directory watchers
		const options = { aggregateTimeout: 50, depth: 1 };
		const wp1 = create(options);
		const isReady = ready(wp1);
		// the deep directory is two levels below the directory, it is only
		// watched as the subdirectory is passed itself
		wp1.watch([path.join(fixtures, "dir"), path.join(fixtures, "dir", "sub")]);
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});

		const startTime = Date.now();
		testHelper.file(path.join("dir", "sub", "deep", "b"));
		await noticed(wp1, path.join("dir", "sub", "deep"), "b", startTime);
		const wp2 = create(options);
		let events = record(wp2);
		let isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, []);
		wp2.close();

		testHelper.file(path.join("dir", "a"));
		await noticed(wp1, "dir", "a", startTime);
		const wp3 = create(options);
		events = record(wp3);
		isReady2 = ready(wp3);
		wp3.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, ["change dir"]);
		wp1.close();
		wp3.close();
	});

	it("catches up on attach with a shallow removal", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const options = { aggregateTimeout: 50, depth: 0 };
		const wp1 = create(options);
		const isReady = ready(wp1);
		wp1.watch([path.join(fixtures, "dir"), path.join(fixtures, "dir", "sub")]);
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});

		const startTime = Date.now();
		testHelper.remove(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		await noticed(wp1, path.join("dir", "sub"), "b", startTime);
		const directoryWatcher = /** @type {{ files: Map<string, unknown> }} */ (
			wp1.watcherManager.directoryWatchers.get(path.join(fixtures, "dir"))
		);
		const end = Date.now() + 10000;
		while (directoryWatcher.files.has(path.join(fixtures, "dir", "a"))) {
			if (Date.now() > end) throw new Error("timed out");
			await new Promise((resolve) => {
				setTimeout(resolve, 10);
			});
		}
		const wp2 = create(options);
		const events = record(wp2);
		const isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, ["change dir"]);
		wp1.close();
		wp2.close();
	});

	it("catches up on attach with only a removal", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const options = { aggregateTimeout: 50, depth: 0 };
		const wp1 = create(options);
		const isReady = ready(wp1);
		wp1.watch([path.join(fixtures, "dir")]);
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});

		const startTime = Date.now();
		testHelper.remove(path.join("dir", "a"));
		const directoryWatcher = /** @type {{ files: Map<string, unknown> }} */ (
			wp1.watcherManager.directoryWatchers.get(path.join(fixtures, "dir"))
		);
		const end = Date.now() + 10000;
		while (directoryWatcher.files.has(path.join(fixtures, "dir", "a"))) {
			if (Date.now() > end) throw new Error("timed out");
			await new Promise((resolve) => {
				setTimeout(resolve, 10);
			});
		}
		const wp2 = create(options);
		const events = record(wp2);
		const isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		assert.deepStrictEqual(events, ["change dir"]);
		wp1.close();
		wp2.close();
	});
});
