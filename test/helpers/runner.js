"use strict";

// The tests run with `node:test` where Node.js has it, and with Jest, which
// CI installs, on older Node.js versions. This module gives both one API.

const Module = require("module");

/* global jest */

// A mock stands in for any function, as the types of Jest's mocks do. Jest's
// own mocks record calls in arrays of another realm, which `assert` tells apart
/* eslint-disable jsdoc/reject-any-type */

/**
 * @typedef {object} JestGlobals
 * @property {(name: string, fn: () => void) => void} describe defines a group of tests
 * @property {JestIt} it defines a test
 * @property {(fn: TestFunction) => void} beforeAll runs before the tests of a group
 * @property {(fn: TestFunction) => void} afterAll runs after the tests of a group
 * @property {(fn: TestFunction) => void} beforeEach runs before each test
 * @property {(fn: TestFunction) => void} afterEach runs after each test
 */

/**
 * @typedef {((name: string, fn: TestFunction, timeout: number | undefined) => void) & { each: (table: readonly unknown[]) => (name: string, fn: (row: any, done: DoneCallback) => void | Promise<void>, timeout: number | undefined) => void }} JestIt
 */

/**
 * @typedef {object} JestObject
 * @property {(timeout: number) => void} setTimeout sets the timeout of tests and hooks
 * @property {(fn: () => void) => void} isolateModules runs with a module registry of its own
 * @property {(name: string, factory: () => unknown) => void} doMock replaces a module
 * @property {(name: string) => void} dontMock stops replacing a module
 */

const jestGlobals = /** @type {JestGlobals} */ (
	/** @type {unknown} */ (global)
);

// Jest defines `jest` in the scope of every module it loads, not globally
const IS_JEST = typeof jest !== "undefined";

const jestObject = /** @type {JestObject} */ (IS_JEST ? jest : undefined);

/** @typedef {typeof import("node:test")} NodeTest */

/** @type {NodeTest | undefined} */
const nodeTest = IS_JEST ? undefined : require("node:test");

/** @typedef {(error?: unknown) => void} DoneCallback */
/** @typedef {(done: DoneCallback) => void} CallbackTest */
/** @typedef {() => void | Promise<void>} PromiseTest */
/** @typedef {CallbackTest | PromiseTest} TestFunction */

/**
 * @template {(...args: any[]) => any} F
 * @typedef {object} MockState
 * @property {Parameters<F>[]} calls the arguments of every call
 */

/**
 * @template {(...args: any[]) => any} F
 * @typedef {(...args: Parameters<F>) => ReturnType<F>} Implementation
 */

/**
 * @template {(...args: any[]) => any} [F=(...args: any[]) => any]
 * @typedef {F & {
 * mock: MockState<F>,
 * mockImplementation: (implementation: Implementation<F>) => Mock<F>,
 * mockImplementationOnce: (implementation: Implementation<F>) => Mock<F>,
 * mockReturnValue: (value: ReturnType<F>) => Mock<F>,
 * mockClear: () => Mock<F>,
 * mockRestore: () => void,
 * }} Mock
 */

// `node:test` has no default timeout, Jest waits 5 seconds
let defaultTimeout = 5000;

/**
 * @param {number} timeout the timeout of the tests and hooks defined after it
 */
const setDefaultTimeout = (timeout) => {
	if (IS_JEST) {
		jestObject.setTimeout(timeout);
	} else {
		defaultTimeout = timeout;
	}
};

/**
 * @param {TestFunction} fn a test or hook, taking a `done` callback or not
 * @returns {(context: unknown, done: DoneCallback) => void | Promise<void>} the same for `node:test`
 */
const toNodeTest = (fn) => {
	if (fn.length === 0) return () => /** @type {PromiseTest} */ (fn)();
	return (context, done) => /** @type {CallbackTest} */ (fn)(done);
};

/**
 * @param {string} name name
 * @param {() => void} fn fn
 */
const describe = (name, fn) => {
	if (nodeTest === undefined) {
		jestGlobals.describe(name, fn);
	} else {
		nodeTest.describe(name, fn);
	}
};

/**
 * @param {string} name name
 * @param {TestFunction} fn fn
 * @param {number=} timeout timeout
 */
const it = (name, fn, timeout) => {
	if (nodeTest === undefined) {
		jestGlobals.it(name, fn, timeout);
	} else {
		nodeTest.it(name, { timeout: timeout || defaultTimeout }, toNodeTest(fn));
	}
};

/**
 * @param {unknown} value a value of a table row
 * @returns {string} the value in a test name, as Jest prints it for `%s`
 */
const format = (value) =>
	typeof value === "string" ? value : JSON.stringify(value);

/**
 * @template T
 * @param {readonly T[]} table one test per row
 * @returns {(name: string, fn: (row: T, done: DoneCallback) => void | Promise<void>, timeout?: number) => void} defines the tests
 */
it.each = (table) => (name, fn, timeout) => {
	if (IS_JEST) {
		jestGlobals.it.each(table)(name, fn, timeout);
		return;
	}
	for (const row of table) {
		it(
			name.replace(/%[sp]/, () => format(row)),
			fn.length <= 1
				? () => fn(row, () => {})
				: (done) => {
						fn(row, done);
					},
			timeout,
		);
	}
};

/**
 * @param {"beforeAll" | "afterAll" | "beforeEach" | "afterEach"} jestName the Jest hook
 * @param {"before" | "after" | "beforeEach" | "afterEach"} nodeName the `node:test` hook
 * @returns {(fn: TestFunction) => void} the hook
 */
const hook = (jestName, nodeName) => (fn) => {
	if (nodeTest === undefined) {
		jestGlobals[jestName](fn);
	} else {
		nodeTest[nodeName](toNodeTest(fn), { timeout: defaultTimeout });
	}
};

const beforeAll = hook("beforeAll", "before");
const afterAll = hook("afterAll", "after");
const beforeEach = hook("beforeEach", "beforeEach");
const afterEach = hook("afterEach", "afterEach");

/** @type {Set<Mock>} */
const spies = new Set();

/**
 * @template {(...args: any[]) => any} F
 * @param {F=} implementation what a call does, nothing by default
 * @param {(() => void)=} restore undoes the spy
 * @returns {Mock<F>} a function that records its calls
 */
const createMock = (implementation, restore) => {
	/** @type {Implementation<F> | undefined} */
	let current = /** @type {Implementation<F> | undefined} */ (implementation);
	/** @type {Implementation<F>[]} */
	const once = [];
	/** @type {MockState<F>} */
	const state = { calls: [] };
	/**
	 * @this {unknown}
	 * @param {Parameters<F>} args args
	 * @returns {ReturnType<F> | undefined} what the implementation returns
	 */
	function mock(...args) {
		state.calls.push(args);
		const next = once.length > 0 ? once.shift() : current;
		return next === undefined ? undefined : next.apply(this, args);
	}
	const result = /** @type {Mock<F>} */ (/** @type {unknown} */ (mock));
	result.mock = state;
	result.mockImplementation = (next) => {
		current = next;
		return result;
	};
	result.mockImplementationOnce = (next) => {
		once.push(next);
		return result;
	};
	result.mockReturnValue = (value) => {
		current = () => value;
		return result;
	};
	result.mockClear = () => {
		state.calls.length = 0;
		return result;
	};
	result.mockRestore = () => {
		spies.delete(/** @type {Mock} */ (/** @type {unknown} */ (result)));
		if (restore !== undefined) restore();
	};
	return result;
};

/**
 * @template {(...args: any[]) => any} F
 * @param {F=} implementation what a call does, nothing by default
 * @returns {Mock<F>} a function that records its calls
 */
const fn = (implementation) => createMock(implementation);

/**
 * @template {object} T
 * @template {keyof T} K
 * @typedef {T[K] extends (...args: any[]) => any ? T[K] : never} MethodOf
 */

/**
 * @template {object} T
 * @template {keyof T} K
 * @param {T} object the object with the method
 * @param {K} method the method to spy on, still called by default
 * @returns {Mock<MethodOf<T, K>>} the spy
 */
const spyOn = (object, method) => {
	const hasOwn = Object.prototype.hasOwnProperty.call(object, method);
	const original = object[method];
	/** @type {Mock<MethodOf<T, K>>} */
	const spy = createMock(
		/** @type {MethodOf<T, K>} */ (/** @type {unknown} */ (original)),
		() => {
			if (hasOwn) {
				object[method] = original;
			} else {
				delete object[method];
			}
		},
	);
	object[method] = /** @type {T[K]} */ (/** @type {unknown} */ (spy));
	spies.add(spy);
	return spy;
};

/**
 * Restores every spy made by `spyOn`.
 */
const restoreAllMocks = () => {
	for (const spy of spies) spy.mockRestore();
};

/**
 * Runs `fn` with a module registry of its own, so what it requires is loaded
 * again, and `mocks` replace the modules of those names.
 * @param {() => void} fn requires the modules to load again
 * @param {Record<string, unknown>=} mocks modules to replace, by name
 */
const isolateModules = (fn, mocks = {}) => {
	const names = Object.keys(mocks);
	if (IS_JEST) {
		jestObject.isolateModules(() => {
			for (const name of names) jestObject.doMock(name, () => mocks[name]);
			fn();
		});
		for (const name of names) jestObject.dontMock(name);
		return;
	}
	// `require.cache` is checked before the built-in modules
	const saved = { ...require.cache };
	for (const key of Object.keys(require.cache)) delete require.cache[key];
	for (const name of names) {
		const mock = new Module(name);
		mock.exports = mocks[name];
		mock.loaded = true;
		require.cache[name] = mock;
	}
	try {
		fn();
	} finally {
		for (const key of Object.keys(require.cache)) delete require.cache[key];
		Object.assign(require.cache, saved);
	}
};

module.exports = {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	fn,
	isolateModules,
	it,
	restoreAllMocks,
	setDefaultTimeout,
	spyOn,
};
