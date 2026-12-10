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

describe("depth", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("reports only the entries of a watched directory with depth 0", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		const wp = new Watchpack({ aggregateTimeout: 50, depth: 0 });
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

		expect(events).toEqual([`add ${path.join("dir", "a")}`]);
		expect(aggregated.map((changes) => [...changes])).toEqual([
			[path.join(fixtures, "dir")],
		]);
		wp.close();
	});

	it("reports one level of subdirectories with depth 1", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.dir(path.join("dir", "sub", "sub2"));
		const wp = new Watchpack({ aggregateTimeout: 50, depth: 1 });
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

		expect(events).toEqual([`add ${path.join("dir", "sub", "a")}`]);
		wp.close();
	});

	it("reports only what is shallow enough of what exists with startTime 0", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const wp = new Watchpack({ aggregateTimeout: 50, depth: 0 });
		const events = record(wp);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")], { startTime: 0 });
		await isReady;
		expect(events.sort()).toEqual(
			[
				`add ${path.join("dir", "a")}`,
				`add-dir ${path.join("dir", "sub")}`,
			].sort(),
		);
		wp.close();
	});

	it("only catches up on attach with changes shallow enough", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		// the same options object shares the directory watchers
		const options = { aggregateTimeout: 50, depth: 0 };
		const wp1 = new Watchpack(options);
		const isReady = ready(wp1);
		wp1.watch([path.join(fixtures, "dir")]);
		await isReady;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});

		const startTime = Date.now();
		testHelper.file(path.join("dir", "sub", "b"));
		await noticed(wp1, path.join("dir", "sub"), "b", startTime);
		const wp2 = new Watchpack(options);
		let events = record(wp2);
		let isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		expect(events).toEqual([]);
		wp2.close();

		testHelper.file(path.join("dir", "a"));
		await noticed(wp1, "dir", "a", startTime);
		const wp3 = new Watchpack(options);
		events = record(wp3);
		isReady2 = ready(wp3);
		wp3.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		expect(events).toEqual(["change dir"]);
		wp1.close();
		wp3.close();
	});

	it("catches up on attach with a shallow removal", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const options = { aggregateTimeout: 50, depth: 0 };
		const wp1 = new Watchpack(options);
		const isReady = ready(wp1);
		wp1.watch([path.join(fixtures, "dir")]);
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
		const wp2 = new Watchpack(options);
		const events = record(wp2);
		const isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		expect(events).toEqual(["change dir"]);
		wp1.close();
		wp2.close();
	});

	it("catches up on attach with only a removal", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "sub", "b"));
		const options = { aggregateTimeout: 50, depth: 0 };
		const wp1 = new Watchpack(options);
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
		const wp2 = new Watchpack(options);
		const events = record(wp2);
		const isReady2 = ready(wp2);
		wp2.watch({ directories: [path.join(fixtures, "dir")], startTime });
		await isReady2;
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		expect(events).toEqual(["change dir"]);
		wp1.close();
		wp2.close();
	});
});
