"use strict";

const fs = require("fs");
const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const reducePlan = require("../lib/reducePlan");
const watchEventSource = require("../lib/watchEventSource");
const TestHelper = require("./helpers/TestHelper");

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

// eslint-disable-next-line jest/no-confusing-set-timeout
jest.setTimeout(20000);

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
		expect(() =>
			handler("rename", /** @type {string} */ (/** @type {unknown} */ (null))),
		).not.toThrow();
		expect(calls).toEqual([["rename", null]]);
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
				expect(checked).toContain(path.join(fixtures, "root", "link"));
				expect(new Set(checked).size).toBe(checked.length);
				for (const [root, entries] of reduced) {
					for (const target of entries.values()) {
						const rel = path.relative(root, target);
						// no merge root above the link holds a path behind it
						expect(
							rel.split(path.sep).includes("link") &&
								!root.includes(`${path.sep}link`),
						).toBe(false);
					}
				}
			});
		});
	} else {
		it("symlinks (not supported in this environment)", () => {
			expect(symlinksSupported).toBe(false);
		});
	}
});

describe("reducePlan symlink check", () => {
	it("should not check for symlinks when the plan fits the limit", () => {
		const plan = new Map([
			["/root/a/x", "a"],
			["/root/a/y", "b"],
		]);
		const isSymlink = jest.fn((/** @type {string} */ _target) => false);
		reducePlan(plan, 10, isSymlink);
		expect(isSymlink).not.toHaveBeenCalled();
	});

	it("should check only the directories it merges, once each", () => {
		const plan = new Map([
			["/root/a/x", "a"],
			["/root/a/y", "b"],
			["/root/b/z", "c"],
		]);
		const isSymlink = jest.fn((/** @type {string} */ _target) => false);
		const reduced = reducePlan(plan, 2, isSymlink);
		expect(reduced.size).toBeLessThanOrEqual(2);
		const targets = isSymlink.mock.calls.map(([target]) => target);
		expect(new Set(targets).size).toBe(targets.length);
		expect(targets).not.toContain("/root/b/z");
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
		expect(watcher.directoryWatcher.path).toBe(path.join(fixtures, "trailing"));
		expect(watcher.path).toBe(path.join(fixtures, "trailing"));
		watcher.close();
	});
});
