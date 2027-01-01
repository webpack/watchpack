"use strict";

const assert = require("assert");
const { spawn } = require("child_process");
const fs = require("fs");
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

setDefaultTimeout(20000);

// CI sets "false" for native watching, as the library reads it
const POLLING =
	Boolean(process.env.WATCHPACK_POLLING) &&
	process.env.WATCHPACK_POLLING !== "false";

// `fs.watch` handles can only stop keeping the process running from Node.js 14.3
const canUnref = (() => {
	const handle = fs.watch(__dirname);
	const result = typeof handle.unref === "function";
	handle.close();
	return result;
})();

// Watches the directory with one Watchpack per entry of `persistent`, writes a
// file once all are ready, says "ready" once all reported it, which leaves an
// aggregated event pending for 5 s, and closes the first one after
// `closeFirstAfter` ms
const child = `
const fs = require("fs");
const path = require("path");
const Watchpack = require(process.argv[1]);
const dir = process.argv[2];
const persistent = JSON.parse(process.argv[3]);
const closeFirstAfter = Number(process.argv[4]);
let pending = persistent.length;
let changing = persistent.length;
// keeps the process running until the change was reported
const keepRunning = setTimeout(() => {}, 15000);
const wps = persistent.map((p) => {
	const wp = new Watchpack({ aggregateTimeout: 5000, persistent: p });
	wp.once("change", () => {
		if (--changing > 0) return;
		// the aggregated event is scheduled right after this listener
		clearTimeout(keepRunning);
		process.stdout.write("ready\\n");
		if (closeFirstAfter >= 0) setTimeout(() => wps[0].close(), closeFirstAfter);
	});
	wp.once("ready", () => {
		if (--pending > 0) return;
		fs.writeFileSync(path.join(dir, "b"), "b");
	});
	wp.watch({ directories: [dir] });
	return wp;
});
`;

// Watches the directory with a non-persistent Watchpack and `atomic`, removes
// a file once ready and says "ready" once the removal is held, which leaves
// the atomic timer pending for 5 s
const atomicChild = `
const fs = require("fs");
const path = require("path");
const Watchpack = require(process.argv[1]);
const dir = process.argv[2];
const wp = new Watchpack({ aggregateTimeout: 50, atomic: 5000, persistent: false });
// keeps the process running until the removal is held
const keepRunning = setInterval(() => {
	if (wp._heldRemovals === undefined || wp._heldRemovals.size === 0) return;
	clearInterval(keepRunning);
	process.stdout.write("ready\\n");
}, 10);
wp.once("ready", () => {
	fs.unlinkSync(path.join(dir, "a"));
});
wp.watch({ directories: [dir] });
`;

// Watches the directory with a non-persistent Watchpack and `awaitWriteFinish`,
// writes a file once ready and says "ready" once its change is held, which
// keeps checking the file for 5 s
const awaitWriteFinishChild = `
const fs = require("fs");
const path = require("path");
const Watchpack = require(process.argv[1]);
const dir = process.argv[2];
const wp = new Watchpack({
	aggregateTimeout: 50,
	awaitWriteFinish: { stabilityThreshold: 5000, pollInterval: 50 },
	persistent: false,
});
// keeps the process running until the change is held
const keepRunning = setInterval(() => {
	if (wp._pendingWrites === undefined || wp._pendingWrites.size === 0) return;
	clearInterval(keepRunning);
	process.stdout.write("ready\\n");
}, 10);
wp.once("ready", () => {
	fs.writeFileSync(path.join(dir, "b"), "b");
});
wp.watch({ directories: [dir] });
`;

/**
 * @param {boolean[]} persistent persistent option of each Watchpack
 * @param {number} closeFirstAfter ms after ready to close the first one, -1 never
 * @param {string} script the child script
 * @returns {Promise<{ ready: boolean, exited: boolean }>} whether the child got ready and then exited normally within 2 s, well before its aggregated event; rejects when it failed or did not get ready within 10 s
 */
const run = (persistent, closeFirstAfter = -1, script = child) =>
	new Promise((resolve, reject) => {
		const proc = spawn(
			process.execPath,
			[
				"-e",
				script,
				path.join(__dirname, "../lib"),
				path.join(fixtures, "dir"),
				JSON.stringify(persistent),
				String(closeFirstAfter),
			],
			{ stdio: ["ignore", "pipe", "inherit"] },
		);
		let ready = false;
		let killed = false;
		/** @type {NodeJS.Timeout | undefined} */
		let timer;
		// a child that never gets ready is killed, not left running
		const readyTimer = setTimeout(() => {
			killed = true;
			proc.kill();
			reject(new Error("child did not get ready"));
		}, 10000);
		proc.stdout.on("data", (data) => {
			if (ready || !String(data).includes("ready")) return;
			ready = true;
			clearTimeout(readyTimer);
			timer = setTimeout(
				() => {
					killed = true;
					proc.kill();
					resolve({ ready, exited: false });
				},
				2000 + Math.max(closeFirstAfter, 0),
			);
		});
		proc.on("error", (err) => {
			clearTimeout(readyTimer);
			reject(err);
		});
		proc.on("exit", (code, signal) => {
			clearTimeout(readyTimer);
			if (killed) return;
			if (timer) clearTimeout(timer);
			if (code !== 0 || signal !== null) {
				reject(new Error(`child failed: code ${code}, signal ${signal}`));
				return;
			}
			resolve({ ready, exited: true });
		});
	});

describe("persistent option", () => {
	it("is true unless set to false", () => {
		const options = [{}, { persistent: true }, { persistent: false }];
		const wps = options.map((option) => new Watchpack(option));
		assert.deepStrictEqual(
			wps.map((wp) => wp.watcherOptions.persistent),
			[true, true, false],
		);
		for (const wp of wps) wp.close();
	});
});

describe("persistent option in a child process", () => {
	// before Node.js 14.3 only polling can stop keeping the process running
	if (!canUnref && !POLLING) return;

	beforeEach((done) => {
		testHelper.before(() => {
			testHelper.dir("dir");
			testHelper.file("dir/a");
			testHelper.tick(done);
		});
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("keeps the process running by default", async () => {
		assert.deepStrictEqual(await run([true]), { ready: true, exited: false });
	});

	it("lets the process exit with persistent: false, even with a pending aggregated event", async () => {
		assert.deepStrictEqual(await run([false]), { ready: true, exited: true });
	});

	it("keeps the process running while another watcher of the same directory is persistent", async () => {
		assert.deepStrictEqual(await run([false, true]), {
			ready: true,
			exited: false,
		});
	});

	it("lets the process exit with persistent: false, even with a removal held by atomic", async () => {
		assert.deepStrictEqual(await run([false], -1, atomicChild), {
			ready: true,
			exited: true,
		});
	});

	it("lets the process exit with persistent: false, even with a change held by awaitWriteFinish", async () => {
		assert.deepStrictEqual(await run([false], -1, awaitWriteFinishChild), {
			ready: true,
			exited: true,
		});
	});

	it("lets the process exit once the persistent watcher of the same directory is closed", async () => {
		assert.deepStrictEqual(await run([true, false], 200), {
			ready: true,
			exited: true,
		});
	});
});
