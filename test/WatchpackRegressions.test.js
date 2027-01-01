"use strict";

const assert = require("assert");
const path = require("path");
const Watchpack = require("../lib/index");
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

setDefaultTimeout(20000);

describe("Watchpack", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should not emit aggregated after close() in a change listener (D089TSIX)", (done) => {
		testHelper.file("a");
		const w = new Watchpack({ aggregateTimeout: 100 });
		let changes = 0;
		let aggregated = 0;
		w.on("change", () => {
			changes++;
			w.close();
		});
		w.on("aggregated", () => {
			aggregated++;
		});
		w.watch([path.join(fixtures, "a")], [], Date.now());
		testHelper.tick(500, () => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				assert.strictEqual(changes, 1);
				assert.strictEqual(aggregated, 0);
				done();
			});
		});
	});

	it("should keep directory watchers that the next watch() uses (C4FMNA80)", (done) => {
		testHelper.file("a");
		testHelper.file("b");
		const w = new Watchpack({});
		w.watch([path.join(fixtures, "a")], [], Date.now());
		const dw = /** @type {import("../lib/index").DirectoryWatcher} */ (
			w.watcherManager.directoryWatchers.get(fixtures)
		);
		w.watch([path.join(fixtures, "b")], [], Date.now());
		assert.strictEqual(w.watcherManager.directoryWatchers.get(fixtures), dw);
		assert.strictEqual(dw.closed, false);
		w.close();
		done();
	});

	it("should not report a missing file from a replaced subscription", (done) => {
		testHelper.file("a");
		const w = new Watchpack({ aggregateTimeout: 100 });
		w.watch([path.join(fixtures, "a")], [], Date.now());
		testHelper.tick(1000, () => {
			/** @type {string[]} */
			const removed = [];
			w.on("remove", (file) => removed.push(file));
			w.watch({ files: [path.join(fixtures, "b")], startTime: 1 });
			w.watch({ files: [path.join(fixtures, "c")], startTime: 1 });
			testHelper.tick(500, () => {
				assert.ok(!removed.includes(path.join(fixtures, "b")));
				assert.ok(removed.includes(path.join(fixtures, "c")));
				w.close();
				done();
			});
		});
	});
});
