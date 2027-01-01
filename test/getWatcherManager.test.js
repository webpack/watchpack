"use strict";

const assert = require("assert");
const path = require("path");
const getWatcherManager = require("../lib/getWatcherManager");
const { describe, it } = require("./helpers/runner");

describe("getWatcherManager", () => {
	it("should cache the WatcherManager for a given options reference", () => {
		const options = { followSymlinks: false };
		const wm1 = getWatcherManager(options);
		const wm2 = getWatcherManager(options);
		assert.strictEqual(wm2, wm1);
	});

	it("should create a new WatcherManager for a new options reference", () => {
		const wm1 = getWatcherManager({});
		const wm2 = getWatcherManager({});
		assert.notStrictEqual(wm2, wm1);
	});

	it("watcherManager constructor defaults options to an empty object", () => {
		const { WatcherManager } = getWatcherManager;
		const wm = new WatcherManager();
		assert.deepStrictEqual(wm.options, {});
		assert.ok(wm.directoryWatchers instanceof Map);
	});

	it("watchFile returns null when the file is its own directory (filesystem root)", () => {
		const { WatcherManager } = getWatcherManager;
		const wm = new WatcherManager({});
		const { root } = path.parse(process.cwd());
		assert.strictEqual(wm.watchFile(root), null);
	});
});
