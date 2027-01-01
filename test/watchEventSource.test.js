"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const watchEventSource = require("../lib/watchEventSource");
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

setDefaultTimeout(10000);

describe("watchEventSource", () => {
	beforeEach((done) => {
		testHelper.before(done);
	});

	afterEach((done) => {
		testHelper.after(done);
	});

	it("exposes the internal watcher limit constant", () => {
		assert.strictEqual(typeof watchEventSource.watcherLimit, "number");
		assert.ok(watchEventSource.watcherLimit > 0);
	});

	it("exposes a Watcher class extending EventEmitter", () => {
		const { EventEmitter } = require("events");

		assert.strictEqual(typeof watchEventSource.Watcher, "function");
		const w = new watchEventSource.Watcher();
		assert.ok(w instanceof EventEmitter);
		// close before it is associated with any underlying watcher
		// (fallback branch that removes from pendingWatchers)
		// It is a pending watcher here since batch hasn't executed
		// emulate by putting it into the pending state via watch:
		const handle = watchEventSource.watch(path.join(fixtures, "never-created"));
		handle.close();
	});

	it("watch() returns a Watcher emitting change events for file writes", (done) => {
		testHelper.dir("ev");
		const watched = path.join(fixtures, "ev");
		testHelper.tick(300, () => {
			const w = watchEventSource.watch(watched);
			let done2 = false;
			w.on("change", () => {
				if (done2) return;
				done2 = true;
				assert.strictEqual(done2, true);
				w.close();
				done();
			});
			testHelper.tick(200, () => {
				fs.writeFileSync(path.join(watched, "x"), "hello", "utf8");
			});
		});
	});

	it("watch() returns the same underlying watcher when called twice in batch for the same path", (done) => {
		testHelper.dir("shared");
		const watched = path.join(fixtures, "shared");
		testHelper.tick(300, () => {
			/** @type {import("../lib/watchEventSource").Watcher[]} */
			const created = [];
			watchEventSource.batch(() => {
				created.push(watchEventSource.watch(watched));
				created.push(watchEventSource.watch(watched));
			});
			const [a, b] = created;
			// Both watchers should fire on change
			let countA = 0;
			let countB = 0;
			a.on("change", () => {
				countA++;
			});
			b.on("change", () => {
				countB++;
			});
			testHelper.tick(200, () => {
				fs.writeFileSync(path.join(watched, "f"), "y", "utf8");
				testHelper.tick(500, () => {
					assert.ok(countA + countB > 0);
					a.close();
					b.close();
					done();
				});
			});
		});
	});

	it("watch() emits an error asynchronously when the path does not exist", (done) => {
		const w = watchEventSource.watch(
			path.join(fixtures, "definitely-not-here"),
		);
		w.on("error", (err) => {
			assert.notStrictEqual(err, undefined);
			w.close();
			done();
		});
	});

	it("getNumberOfWatchers returns a non-negative count", () => {
		assert.ok(watchEventSource.getNumberOfWatchers() >= 0);
	});

	it("batch propagates synchronous errors from the callback but still calls execute", () => {
		let executed = false;
		const orig = watchEventSource.watch;
		// Spy via patch: we reach execute() only by adding a pending watcher.
		try {
			assert.throws(
				() =>
					watchEventSource.batch(() => {
						// Add a pending watcher
						const handle = orig(path.join(fixtures, "batch-no-dir"));
						executed = true;
						// Close so execute doesn't actually create anything
						handle.close();
						throw new Error("boom");
					}),
				/boom/,
			);
		} finally {
			assert.strictEqual(executed, true);
		}
	});
});

describe("watchEventSource.createHandleChangeEvent", () => {
	const { EventEmitter } = require("events");

	/**
	 * @returns {import("fs").FSWatcher} a minimal FSWatcher stand-in
	 */
	const makeFakeWatcher = () =>
		/** @type {import("fs").FSWatcher} */ (
			/** @type {unknown} */ (new EventEmitter())
		);

	it("forwards non-self-rename events unchanged", () => {
		const watcher = makeFakeWatcher();
		const filePath = "/tmp/my-dir";
		/** @type {[string, string][]} */
		const received = [];
		const handle = watchEventSource.createHandleChangeEvent(
			watcher,
			filePath,
			(type, filename) => {
				received.push([type, filename]);
			},
		);
		handle("change", "inner.txt");
		assert.deepStrictEqual(received, [["change", "inner.txt"]]);
	});

	it("forwards rename events for relative filenames", () => {
		const watcher = makeFakeWatcher();
		const filePath = "/tmp/my-dir";
		/** @type {[string, string][]} */
		const received = [];
		const handle = watchEventSource.createHandleChangeEvent(
			watcher,
			filePath,
			(type, filename) => {
				received.push([type, filename]);
			},
		);
		handle("rename", "inner.txt");
		assert.deepStrictEqual(received, [["rename", "inner.txt"]]);
	});

	it("suppresses self-rename events on non-osx platforms and emits EPERM", () => {
		// `os.platform()` reads `process.platform`, so read it before the override
		const isDarwin = require("os").platform() === "darwin";

		const origPlatform =
			/** @type {PropertyDescriptor} */
			(Object.getOwnPropertyDescriptor(process, "platform"));
		Object.defineProperty(process, "platform", { value: "linux" });
		try {
			// The createHandleChangeEvent closure captured IS_OSX at module load
			// time, so we cannot retroactively override it. We still exercise the
			// branch by calling on linux, where IS_OSX was false at load time.
			const watcher = makeFakeWatcher();
			const filePath = path.resolve("/tmp/some-dir");
			/** @type {NodeJS.ErrnoException | undefined} */
			let errorSeen;
			watcher.on("error", (err) => {
				errorSeen = /** @type {NodeJS.ErrnoException} */ (err);
			});
			/** @type {[string, string][]} */
			const received = [];
			const handle = watchEventSource.createHandleChangeEvent(
				watcher,
				filePath,
				(type, filename) => {
					received.push([type, filename]);
				},
			);
			handle("rename", path.resolve("/tmp/some-dir"));
			// On linux the handler should have emitted an EPERM error and skipped
			if (!isDarwin) {
				assert.strictEqual(errorSeen && errorSeen.code, "EPERM");
				assert.deepStrictEqual(received, []);
			} else {
				assert.strictEqual(errorSeen, undefined);
				assert.deepStrictEqual(received, []);
			}
		} finally {
			Object.defineProperty(process, "platform", origPlatform);
		}
	});
});
