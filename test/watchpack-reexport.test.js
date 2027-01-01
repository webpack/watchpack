"use strict";

const assert = require("assert");
const { describe, it } = require("./helpers/runner");

describe("watchpack re-export", () => {
	it("should re-export the same class as the main entry", () => {
		const WatchpackMain = require("../lib");
		const WatchpackAlt = require("../lib/watchpack");

		assert.strictEqual(WatchpackAlt, WatchpackMain);
		const instance = new WatchpackAlt();
		assert.ok(instance instanceof WatchpackMain);
		instance.close();
	});
});
