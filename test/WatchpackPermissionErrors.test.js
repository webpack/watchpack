"use strict";

const assert = require("assert");
const path = require("path");
const fs = require("graceful-fs");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	fn,
	it,
	restoreAllMocks,
	setDefaultTimeout,
	spyOn,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

setDefaultTimeout(20000);

/**
 * @param {string} syscall syscall
 * @param {string} target path
 * @returns {NodeJS.ErrnoException} a permission error, as the file system gives it
 */
const accessDenied = (syscall, target) => {
	/** @type {NodeJS.ErrnoException} */
	const err = new Error(`EACCES: permission denied, ${syscall} '${target}'`);
	err.code = "EACCES";
	err.syscall = syscall;
	err.path = target;
	return err;
};

/**
 * Makes reading a directory or the stats of a path fail for lack of
 * permission (the tests may run as root, where chmod does not do that).
 * @param {"readdir" | "lstat"} method method
 * @param {string | string[]} target path, or paths
 */
const denyAccess = (method, target) => {
	const targets = new Set(Array.isArray(target) ? target : [target]);
	const methods =
		/** @type {Record<string, (...args: unknown[]) => unknown>} */ (
			/** @type {unknown} */ (fs)
		);
	const original = methods[method];
	spyOn(methods, method).mockImplementation((item, ...rest) => {
		if (!targets.has(/** @type {string} */ (item))) {
			return Reflect.apply(original, fs, [item, ...rest]);
		}
		const callback = /** @type {(err: Error) => void} */ (
			rest[rest.length - 1]
		);
		process.nextTick(() =>
			callback(accessDenied(method, /** @type {string} */ (item))),
		);
	});
	if (method !== "lstat") return;
	const originalSync = methods.lstatSync;
	spyOn(methods, "lstatSync").mockImplementation((item, ...rest) => {
		if (targets.has(/** @type {string} */ (item))) {
			throw accessDenied("lstat", /** @type {string} */ (item));
		}
		return Reflect.apply(originalSync, fs, [item, ...rest]);
	});
};

/**
 * @param {InstanceType<typeof Watchpack>} wp watchpack
 * @returns {Promise<void>} resolves on the next "ready" event
 */
const ready = (wp) =>
	new Promise((resolve) => {
		wp.once("ready", () => resolve(undefined));
	});

/** @type {InstanceType<typeof Watchpack>[]} */
let created = [];
let settled = false;

/**
 * Creates a watchpack that is closed after the test also when the test
 * fails. Before the first one of a test it waits a moment, so events of
 * files the test just created (macOS reports them after watching starts)
 * are not taken for changes.
 * @param {import("../lib").WatchOptions} options options
 * @returns {Promise<InstanceType<typeof Watchpack>>} the watchpack
 */
const watchpack = async (options) => {
	if (!settled) {
		settled = true;
		await new Promise((resolve) => {
			setTimeout(resolve, 1000);
		});
	}
	const wp = new Watchpack(options);
	created.push(wp);
	return wp;
};

describe("ignorePermissionErrors", () => {
	beforeEach((done) => {
		created = [];
		settled = false;
		testHelper.before(done);
	});

	afterEach((done) => {
		for (const wp of created) wp.close();
		restoreAllMocks();
		testHelper.after(done);
	});

	it("ignores a directory that cannot be read by default", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		denyAccess("readdir", path.join(fixtures, "dir", "sub"));
		const wp = await watchpack({ aggregateTimeout: 50 });
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(errors, []);
		wp.close();
	});

	it("reports a directory that cannot be read with ignorePermissionErrors: false", async () => {
		testHelper.dir("dir");
		testHelper.dir(path.join("dir", "sub"));
		const sub = path.join(fixtures, "dir", "sub");
		denyAccess("readdir", sub);
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
		});
		/** @type {NodeJS.ErrnoException[]} */
		const errors = [];
		wp.on("error", (err) =>
			errors.push(/** @type {NodeJS.ErrnoException} */ (err)),
		);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(
			errors.map((err) => [err.code, err.path]),
			[["EACCES", sub]],
		);
		wp.close();
	});

	it("reports a file that cannot be stat'ed with ignorePermissionErrors: false", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const file = path.join(fixtures, "dir", "a");
		denyAccess("lstat", file);
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
		});
		/** @type {NodeJS.ErrnoException[]} */
		const errors = [];
		wp.on("error", (err) =>
			errors.push(/** @type {NodeJS.ErrnoException} */ (err)),
		);
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(
			errors.map((err) => [err.code, err.path]),
			[["EACCES", file]],
		);
		wp.close();
	});

	it("does not report an ignored file that cannot be stat'ed", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		testHelper.file(path.join("dir", "private"));
		denyAccess("lstat", path.join(fixtures, "dir", "private"));
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
			ignored: "**/private",
		});
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(errors, []);
		wp.close();
	});

	it("does not report an ignored directory that cannot be read", async () => {
		testHelper.dir("private");
		testHelper.file(path.join("private", "a"));
		denyAccess("readdir", path.join(fixtures, "private"));
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
			// the directory, not what is in it
			ignored: /private$/,
		});
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		// a file passed explicitly is watched, even in an ignored directory
		wp.watch({ files: [path.join(fixtures, "private", "a")] });
		await isReady;
		assert.deepStrictEqual(errors, []);
		wp.close();
	});

	it("reports nothing with ignorePermissionErrors: true", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		denyAccess("lstat", path.join(fixtures, "dir", "a"));
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: true,
		});
		/** @type {unknown[]} */
		const errors = [];
		wp.on("error", (err) => errors.push(err));
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		assert.deepStrictEqual(errors, []);
		wp.close();
	});

	it("reports a parent directory that cannot be read when the watched one cannot be read", async () => {
		testHelper.dir("locked");
		testHelper.dir(path.join("locked", "sub"));
		const locked = path.join(fixtures, "locked");
		const sub = path.join(locked, "sub");
		// both at once: a second spy on the same method replaces the first
		denyAccess("readdir", [locked, sub]);
		const log = spyOn(console, "error").mockImplementation(() => {});
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
		});
		/** @type {NodeJS.ErrnoException[]} */
		const errors = [];
		const reported = new Promise((resolve) => {
			wp.on("error", (err) => {
				errors.push(/** @type {NodeJS.ErrnoException} */ (err));
				if (errors.length === 2) resolve(undefined);
			});
		});
		wp.watch({ directories: [sub] });
		await reported;
		// the parent directory is watched to see the watched one come back
		assert.deepStrictEqual(
			new Set(errors.map((err) => `${err.code} ${err.path}`)),
			new Set([`EACCES ${sub}`, `EACCES ${locked}`]),
		);
		assert.strictEqual(log.mock.calls.length, 0);
		wp.close();
	});

	it("does not report an entry of the parent directory to the watchers of a missing sibling", async () => {
		testHelper.dir("parent");
		testHelper.file(path.join("parent", "private"));
		const parent = path.join(fixtures, "parent");
		const privateFile = path.join(parent, "private");
		denyAccess("lstat", privateFile);
		const log = spyOn(console, "error").mockImplementation(() => {});
		const options = { aggregateTimeout: 50, ignorePermissionErrors: false };
		// watches the missing directory in the parent directory
		const missing = await watchpack(options);
		/** @type {unknown[]} */
		const missingErrors = [];
		missing.on("error", (err) => missingErrors.push(err));
		const wp = await watchpack(options);
		/** @type {NodeJS.ErrnoException[]} */
		const errors = [];
		wp.on("error", (err) =>
			errors.push(/** @type {NodeJS.ErrnoException} */ (err)),
		);
		// both watch the parent directory before its scan reads the entry,
		// which is when the error is reported to the watchers it has
		const missingReady = ready(missing);
		const isReady = ready(wp);
		missing.watch({ directories: [path.join(parent, "missing")] });
		wp.watch({ files: [privateFile] });
		await Promise.all([missingReady, isReady]);
		assert.deepStrictEqual(
			errors.map((err) => [err.code, err.path]),
			[["EACCES", privateFile]],
		);
		assert.deepStrictEqual(missingErrors, []);
		assert.strictEqual(log.mock.calls.length, 0);
	});

	describe("an error listener that closes the watchpack", () => {
		/**
		 * @param {InstanceType<typeof Watchpack>} wp watchpack
		 * @returns {Promise<NodeJS.ErrnoException[]>} the errors, once the first closed the watchpack
		 */
		const closeOnError = (wp) =>
			new Promise((resolve) => {
				/** @type {NodeJS.ErrnoException[]} */
				const errors = [];
				wp.on("error", (err) => {
					errors.push(/** @type {NodeJS.ErrnoException} */ (err));
					wp.close();
					// later errors and events would arrive meanwhile
					setTimeout(() => resolve(errors), 500);
				});
			});

		it("stops the scan of a directory that cannot be read", async () => {
			testHelper.dir("dir");
			const dir = path.join(fixtures, "dir");
			denyAccess("readdir", dir);
			const wp = await watchpack({
				aggregateTimeout: 50,
				ignorePermissionErrors: false,
			});
			const changes = fn();
			wp.on("change", changes);
			const errors = closeOnError(wp);
			wp.watch({ directories: [dir] });
			assert.deepStrictEqual(
				(await errors).map((err) => [err.code, err.path]),
				[["EACCES", dir]],
			);
			assert.strictEqual(changes.mock.calls.length, 0);
		});

		it("stops the scan of a directory with a file that cannot be stat'ed", async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "a"));
			const file = path.join(fixtures, "dir", "a");
			denyAccess("lstat", file);
			const wp = await watchpack({
				aggregateTimeout: 50,
				ignorePermissionErrors: false,
			});
			const errors = closeOnError(wp);
			wp.watch([path.join(fixtures, "dir")]);
			assert.deepStrictEqual(
				(await errors).map((err) => [err.code, err.path]),
				[["EACCES", file]],
			);
		});

		it("stops handling a change of a file that cannot be stat'ed", async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "a"));
			const file = path.join(fixtures, "dir", "a");
			const wp = await watchpack({
				aggregateTimeout: 50,
				ignorePermissionErrors: false,
			});
			const changes = fn();
			wp.on("change", changes);
			const errors = closeOnError(wp);
			const isReady = ready(wp);
			wp.watch([path.join(fixtures, "dir")]);
			await isReady;
			denyAccess("lstat", file);
			testHelper.file(path.join("dir", "a"));
			assert.deepStrictEqual(
				(await errors).map((err) => [err.code, err.path]),
				[["EACCES", file]],
			);
			assert.strictEqual(changes.mock.calls.length, 0);
		});
	});

	it("reports a file that cannot be stat'ed after it changed with ignorePermissionErrors: false", async () => {
		testHelper.dir("dir");
		testHelper.file(path.join("dir", "a"));
		const file = path.join(fixtures, "dir", "a");
		const wp = await watchpack({
			aggregateTimeout: 50,
			ignorePermissionErrors: false,
		});
		/** @type {NodeJS.ErrnoException[]} */
		const errors = [];
		const reported = new Promise((resolve) => {
			wp.on("error", (err) => {
				errors.push(/** @type {NodeJS.ErrnoException} */ (err));
				resolve(undefined);
			});
		});
		const isReady = ready(wp);
		wp.watch([path.join(fixtures, "dir")]);
		await isReady;
		denyAccess("lstat", file);
		testHelper.file(path.join("dir", "a"));
		await reported;
		assert.strictEqual(errors[0].code, "EACCES");
		assert.strictEqual(errors[0].path, file);
		wp.close();
	});

	describe("a watcher that attaches after the error was reported", () => {
		/**
		 * @param {InstanceType<typeof Watchpack>} wp watchpack
		 * @returns {NodeJS.ErrnoException[]} the errors it emits
		 */
		const recordErrors = (wp) => {
			/** @type {NodeJS.ErrnoException[]} */
			const errors = [];
			wp.on("error", (err) =>
				errors.push(/** @type {NodeJS.ErrnoException} */ (err)),
			);
			return errors;
		};

		/** @returns {Promise<void>} resolves after the replayed errors */
		const settle = () =>
			new Promise((resolve) => {
				setTimeout(resolve, 200);
			});

		const options = { aggregateTimeout: 50, ignorePermissionErrors: false };

		/**
		 * Watches the directory with a file that cannot be stat'ed, with
		 * another watchpack that shares the directory watcher.
		 * @returns {Promise<{ file: string, dir: string, first: InstanceType<typeof Watchpack>, firstErrors: NodeJS.ErrnoException[] }>} the paths and the first watchpack
		 */
		const scanFirst = async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "a"));
			const dir = path.join(fixtures, "dir");
			const file = path.join(dir, "a");
			denyAccess("lstat", file);
			const first = await watchpack(options);
			const firstErrors = recordErrors(first);
			const isReady = ready(first);
			first.watch({ directories: [dir] });
			await isReady;
			assert.deepStrictEqual(
				firstErrors.map((err) => err.path),
				[file],
			);
			return { file, dir, first, firstErrors };
		};

		it("reports the error of a file to a watchpack that watches it later", async () => {
			const { file, firstErrors } = await scanFirst();
			const late = await watchpack(options);
			const errors = recordErrors(late);
			const isReady = ready(late);
			late.watch({ files: [file] });
			await isReady;
			await settle();
			// a poll can fail again and report a new error, so look for the
			// error the first watchpack got
			assert.strictEqual(
				errors.filter((err) => err === firstErrors[0]).length,
				1,
			);
		});

		it("reports the errors in a directory to a watchpack that watches it later", async () => {
			const { dir, firstErrors } = await scanFirst();
			const late = await watchpack(options);
			const errors = recordErrors(late);
			const isReady = ready(late);
			late.watch({ directories: [dir] });
			await isReady;
			await settle();
			// a poll can fail again and report a new error, so look for the
			// error the first watchpack got
			assert.strictEqual(
				errors.filter((err) => err === firstErrors[0]).length,
				1,
			);
		});

		it("reports the error of an unreadable directory to a watchpack that watches it later", async () => {
			testHelper.dir("dir");
			const dir = path.join(fixtures, "dir");
			denyAccess("readdir", dir);
			const first = await watchpack(options);
			const firstErrors = recordErrors(first);
			let isReady = ready(first);
			first.watch({ directories: [dir] });
			await isReady;
			assert.deepStrictEqual(
				firstErrors.map((err) => [err.code, err.path]),
				[["EACCES", dir]],
			);
			const late = await watchpack(options);
			const errors = recordErrors(late);
			isReady = ready(late);
			late.watch({ directories: [dir] });
			await isReady;
			await settle();
			assert.strictEqual(
				errors.filter((err) => err === firstErrors[0]).length,
				1,
			);
		});

		it("reports the errors in a subdirectory to a watchpack that watches the directory later", async () => {
			testHelper.dir("dir");
			testHelper.dir(path.join("dir", "sub"));
			testHelper.file(path.join("dir", "sub", "a"));
			const dir = path.join(fixtures, "dir");
			const file = path.join(dir, "sub", "a");
			denyAccess("lstat", file);
			const first = await watchpack(options);
			const firstErrors = recordErrors(first);
			let isReady = ready(first);
			first.watch({ directories: [dir] });
			await isReady;
			assert.deepStrictEqual(
				firstErrors.map((err) => err.path),
				[file],
			);
			const late = await watchpack(options);
			const errors = recordErrors(late);
			isReady = ready(late);
			late.watch({ directories: [dir] });
			await isReady;
			await settle();
			assert.strictEqual(
				errors.filter((err) => err === firstErrors[0]).length,
				1,
			);
		});

		it("reports the error of a file to a watchpack that watches it later in another casing", async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "A"));
			const dir = path.join(fixtures, "dir");
			const file = path.join(dir, "A");
			denyAccess("lstat", file);
			const first = await watchpack(options);
			const firstErrors = recordErrors(first);
			let isReady = ready(first);
			first.watch({ directories: [dir] });
			await isReady;
			assert.deepStrictEqual(
				firstErrors.map((err) => err.path),
				[file],
			);
			const late = await watchpack(options);
			const errors = recordErrors(late);
			isReady = ready(late);
			late.watch({ files: [path.join(dir, "a")] });
			await isReady;
			await settle();
			assert.strictEqual(
				errors.filter((err) => err === firstErrors[0]).length,
				1,
			);
		});

		it("does not report an error again to the watchpack that got it", async () => {
			const { file, dir, first, firstErrors } = await scanFirst();
			const isReady = ready(first);
			first.watch({ directories: [dir], files: [file] });
			await isReady;
			await settle();
			// A poll can fail again and report a new error, but the error the
			// watchpack already got is not replayed to it.
			assert.strictEqual(firstErrors[0].path, file);
			assert.strictEqual(new Set(firstErrors).size, firstErrors.length);
		});

		it("does not report an error of an entry that can be read again", async () => {
			const { file, first } = await scanFirst();
			restoreAllMocks();
			const changed = new Promise((resolve) => {
				first.once("change", resolve);
			});
			testHelper.file(path.join("dir", "a"));
			await changed;
			const late = await watchpack(options);
			const errors = recordErrors(late);
			const isReady = ready(late);
			late.watch({ files: [file] });
			await isReady;
			await settle();
			assert.deepStrictEqual(errors, []);
		});

		it("does not report an error with ignorePermissionErrors: true", async () => {
			testHelper.dir("dir");
			testHelper.file(path.join("dir", "a"));
			const dir = path.join(fixtures, "dir");
			const file = path.join(dir, "a");
			denyAccess("lstat", file);
			const quiet = { aggregateTimeout: 50, ignorePermissionErrors: true };
			const first = await watchpack(quiet);
			let isReady = ready(first);
			first.watch({ directories: [dir] });
			await isReady;
			const late = await watchpack(quiet);
			const errors = recordErrors(late);
			isReady = ready(late);
			late.watch({ files: [file] });
			await isReady;
			await settle();
			assert.deepStrictEqual(errors, []);
		});
	});
});
