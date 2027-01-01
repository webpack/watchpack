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
const testHelper = new TestHelper(fixtures);

setDefaultTimeout(15000);

describe("polled Watchpack", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should set poll:true as the poll option", (done) => {
		const w = new Watchpack({
			aggregateTimeout: 100,
			poll: true,
		});
		assert.strictEqual(w.watcherOptions.poll, true);
		w.watch([], []);
		testHelper.tick(300, () => {
			w.close();
			done();
		});
	});

	it("should accept a numeric poll interval", (done) => {
		const w = new Watchpack({
			aggregateTimeout: 100,
			poll: 200,
		});
		assert.strictEqual(w.watcherOptions.poll, 200);
		w.watch([], []);
		testHelper.tick(300, () => {
			w.close();
			done();
		});
	});

	it("should detect a file creation on an existing file in polled mode", (done) => {
		testHelper.file("a");
		testHelper.tick(500, () => {
			const w = new Watchpack({
				aggregateTimeout: 100,
				poll: 150,
			});
			w.once("aggregated", (changes) => {
				assert.ok([...changes].includes(path.join(fixtures, "a")));
				w.close();
				done();
			});
			w.watch([path.join(fixtures, "a")], [], Date.now() - 10000);
			testHelper.tick(300, () => {
				testHelper.file("a");
			});
		});
	});

	it("should detect a file removal in polled mode", (done) => {
		testHelper.file("a");
		testHelper.tick(300, () => {
			const w = new Watchpack({
				aggregateTimeout: 100,
				poll: 150,
			});
			w.on("aggregated", (_changes, removals) => {
				if (!removals.has(path.join(fixtures, "a"))) return;
				assert.ok([...removals].includes(path.join(fixtures, "a")));
				w.close();
				done();
			});
			w.watch([path.join(fixtures, "a")], []);
			testHelper.tick(300, () => {
				testHelper.remove("a");
			});
		});
	});
});
