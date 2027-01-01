"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const reducePlan = require("../lib/reducePlan");
const watchEventSource = require("../lib/watchEventSource");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	fn,
	it,
	setDefaultTimeout,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let symlinksSupported = false;
try {
	const probe = path.join(__dirname, "symlink-probe-findings");
	fs.symlinkSync(__dirname, probe, "dir");
	fs.unlinkSync(probe);
	symlinksSupported = true;
} catch (_err) {
	// no symlinks here
}

setDefaultTimeout(20000);

describe("watchEventSource", () => {
	it("should not throw for a rename event without filename (8FLDLG8P)", () => {
		const fakeWatcher = /** @type {import("fs").FSWatcher} */ (
			/** @type {unknown} */ ({ emit: () => true })
		);
		/** @type {[string, string][]} */
		const calls = [];
		const handler = watchEventSource.createHandleChangeEvent(
			fakeWatcher,
			path.join(fixtures, "dir"),
			(type, filename) => calls.push([type, filename]),
		);
		assert.doesNotThrow(() =>
			handler("rename", /** @type {string} */ (/** @type {unknown} */ (null))),
		);
		assert.deepStrictEqual(calls, [["rename", null]]);
	});
});

describe("reducePlan with symlinks", () => {
	if (symlinksSupported) {
		describe("reducePlan", () => {
			beforeEach((done) => {
				testHelper.before(done);
			});

			afterEach((done) => {
				testHelper.after(done);
			});

			it("should not merge across a symlinked directory (ZSU9R3OA)", () => {
				testHelper.dir("target");
				testHelper.dir(path.join("target", "x"));
				testHelper.dir(path.join("target", "y"));
				testHelper.dir("root");
				testHelper.dir(path.join("root", "z"));
				fs.symlinkSync(
					path.join(fixtures, "target"),
					path.join(fixtures, "root", "link"),
					"dir",
				);
				const plan = new Map([
					[path.join(fixtures, "root", "link", "x"), "a"],
					[path.join(fixtures, "root", "link", "y"), "b"],
					[path.join(fixtures, "root", "z"), "c"],
				]);
				/** @type {string[]} */
				const checked = [];
				const reduced = reducePlan(plan, 1, (target) => {
					checked.push(target);
					// as in watchEventSource: a path that is not there is no link
					try {
						return fs.lstatSync(target).isSymbolicLink();
					} catch (_err) {
						return false;
					}
				});
				assert.ok(checked.includes(path.join(fixtures, "root", "link")));
				assert.strictEqual(new Set(checked).size, checked.length);
				for (const [root, entries] of reduced) {
					for (const target of entries.values()) {
						const rel = path.relative(root, target);
						// no merge root above the link holds a path behind it
						assert.strictEqual(
							rel.split(path.sep).includes("link") &&
								!root.includes(`${path.sep}link`),
							false,
						);
					}
				}
			});
		});
	} else {
		it("symlinks (not supported in this environment)", () => {
			assert.strictEqual(symlinksSupported, false);
		});
	}
});

describe("reducePlan symlink check", () => {
	it("should not check for symlinks when the plan fits the limit", () => {
		const plan = new Map([
			["/root/a/x", "a"],
			["/root/a/y", "b"],
		]);
		const isSymlink = fn((/** @type {string} */ _target) => false);
		reducePlan(plan, 10, isSymlink);
		assert.strictEqual(isSymlink.mock.calls.length, 0);
	});

	it("should check only the directories it merges, once each", () => {
		const plan = new Map([
			["/root/a/x", "a"],
			["/root/a/y", "b"],
			["/root/b/z", "c"],
		]);
		const isSymlink = fn((/** @type {string} */ _target) => false);
		const reduced = reducePlan(plan, 2, isSymlink);
		assert.ok(reduced.size <= 2);
		const targets = isSymlink.mock.calls.map(([target]) => target);
		assert.strictEqual(new Set(targets).size, targets.length);
		assert.ok(!targets.includes("/root/b/z"));
	});
});

describe("getWatcherManager", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("should watch a directory with a trailing slash as the directory (AS9G4JMP)", () => {
		testHelper.dir("trailing");
		const manager = getWatcherManager({});
		const watcher = manager.watchDirectory(
			`${path.join(fixtures, "trailing")}${path.sep}`,
		);
		assert.strictEqual(
			watcher.directoryWatcher.path,
			path.join(fixtures, "trailing"),
		);
		assert.strictEqual(watcher.path, path.join(fixtures, "trailing"));
		watcher.close();
	});
});
