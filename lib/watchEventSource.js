/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const { EventEmitter } = require("events");
const fs = require("fs");
const path = require("path");
const reducePlan = require("./reducePlan");

/** @typedef {import("fs").FSWatcher} FSWatcher */

/**
 * Lets a shared `fs.watch` handle keep the process running only while one
 * of its watchers is persistent. `ref` and `unref` need Node.js 14.3.
 * @param {FSWatcher | undefined} handle handle
 * @param {boolean} persistent true when a watcher of the handle is persistent
 */
const setPersistent = (handle, persistent) => {
	if (handle === undefined) return;
	if (persistent) {
		if (typeof handle.ref === "function") handle.ref();
	} else if (typeof handle.unref === "function") {
		handle.unref();
	}
};
/** @typedef {import("./index").EventType} EventType */
/**
 * @template {import("./index").EventMap} T
 * @typedef {import("./index").EventArguments<T>} EventArguments
 */

const IS_OSX = require("os").platform() === "darwin";
const IS_WIN = require("os").platform() === "win32";

const SUPPORTS_RECURSIVE_WATCHING = IS_OSX || IS_WIN;

// Use 20 for OSX to make `FSWatcher.close` faster
// https://github.com/nodejs/node/issues/29949
const watcherLimit =
	// @ts-expect-error avoid additional checks
	+process.env.WATCHPACK_WATCHER_LIMIT || (IS_OSX ? 20 : 10000);

const recursiveWatcherLogging = Boolean(
	process.env.WATCHPACK_RECURSIVE_WATCHER_LOGGING,
);

// On macOS libuv shares one FSEventStream between all directory watchers of a
// process and recreates it from "now" whenever one starts or stops, so events
// it had not delivered yet are lost. Every watcher rescans once that settles.
const RESCAN_ON_RESTART =
	IS_OSX || Boolean(process.env.WATCHPACK_RESCAN_ON_RESTART);
// @ts-expect-error avoid additional checks
const RESCAN_DELAY = +process.env.WATCHPACK_RESCAN_DELAY || 200;

let isBatch = false;
let executeScheduled = false;
let watcherCount = 0;

/** @type {Map<Watcher, string>} */
const pendingWatchers = new Map();

/** @type {Map<string, RecursiveWatcher>} */
const recursiveWatchers = new Map();

/** @type {Map<string, DirectWatcher>} */
const directWatchers = new Map();

/** @type {Map<Watcher, RecursiveWatcher | DirectWatcher>} */
const underlyingWatcher = new Map();

/** @type {Set<Watcher>} */
const activeWatchers = new Set();

/** @type {NodeJS.Timeout | undefined} */
let rescanTimer;

const streamRestarted = () => {
	if (!RESCAN_ON_RESTART) return;
	if (rescanTimer) clearTimeout(rescanTimer);
	rescanTimer = setTimeout(() => {
		rescanTimer = undefined;
		for (const w of activeWatchers) w.emit("rescan");
	}, RESCAN_DELAY);
	if (rescanTimer.unref) rescanTimer.unref();
};

/**
 * @param {string} filePath file path
 * @returns {NodeJS.ErrnoException} new error with file path in the message
 */
function createEPERMError(filePath) {
	const error =
		/** @type {NodeJS.ErrnoException} */
		(new Error(`Operation not permitted: ${filePath}`));
	error.code = "EPERM";
	return error;
}

/**
 * @param {FSWatcher} watcher watcher
 * @param {string} filePath a file path
 * @param {(type: "rename" | "change", filename: string) => void} handleChangeEvent function to handle change
 * @returns {(type: "rename" | "change", filename: string) => void} handler of change event
 */
function createHandleChangeEvent(watcher, filePath, handleChangeEvent) {
	// path.basename(filePath) is invariant for the lifetime of the watcher,
	// so compute it once rather than on every dispatched event.
	const ownBasename = path.basename(filePath);
	return (type, filename) => {
		// TODO: After Node.js v22, fs.watch(dir) and deleting a dir will trigger the rename change event.
		// Here we just ignore it and keep the same behavior as before v22
		// https://github.com/libuv/libuv/pull/4376
		if (
			type === "rename" &&
			// Node.js gives no filename on some platforms
			filename &&
			path.isAbsolute(filename) &&
			path.basename(filename) === ownBasename
		) {
			if (!IS_OSX) {
				// Before v22, windows will throw EPERM error
				watcher.emit("error", createEPERMError(filename));
			}
			// Before v22, macos nothing to do
			return;
		}
		handleChangeEvent(type, filename);
	};
}

class DirectWatcher {
	/**
	 * @param {string} filePath file path
	 */
	constructor(filePath) {
		this.filePath = filePath;
		this.watchers = new Set();
		// watchers that keep the process running
		this.persistentWatchers = 0;
		/** @type {FSWatcher | undefined} */
		this.watcher = undefined;
		try {
			const watcher = fs.watch(filePath);

			this.watcher = watcher;
			const handleChangeEvent = createHandleChangeEvent(
				watcher,
				filePath,
				(type, filename) => {
					for (const w of this.watchers) {
						w.emit("change", type, filename);
					}
				},
			);
			watcher.on("change", handleChangeEvent);
			watcher.on("error", (error) => {
				for (const w of this.watchers) {
					w.emit("error", error);
				}
			});
		} catch (err) {
			process.nextTick(() => {
				for (const w of this.watchers) {
					w.emit("error", err);
				}
			});
		}
		watcherCount++;
		streamRestarted();
	}

	/**
	 * @param {Watcher} watcher a watcher
	 */
	add(watcher) {
		underlyingWatcher.set(watcher, this);
		if (this.watchers.has(watcher)) return;
		this.watchers.add(watcher);
		if (watcher.persistent && this.persistentWatchers++ === 0) {
			setPersistent(this.watcher, true);
		} else if (this.watchers.size === 1) {
			setPersistent(this.watcher, false);
		}
	}

	/**
	 * @param {Watcher} watcher a watcher
	 */
	remove(watcher) {
		if (!this.watchers.delete(watcher)) return;
		if (watcher.persistent && --this.persistentWatchers === 0) {
			setPersistent(this.watcher, false);
		}
		if (this.watchers.size === 0) {
			directWatchers.delete(this.filePath);
			watcherCount--;
			if (this.watcher) {
				this.watcher.close();
				streamRestarted();
			}
		}
	}

	getWatchers() {
		return this.watchers;
	}
}

/** @typedef {Set<Watcher>} WatcherSet */

/**
 * A recursive watcher only exists on case-insensitive, normalization-insensitive
 * file systems (macOS, Windows): the path the OS reports for a change may
 * differ in case or Unicode normalization from the path that was watched.
 * @param {string} subpath a path relative to the root of a recursive watcher
 * @returns {string} key to find the watchers of that path
 */
const recursiveKey = (subpath) => subpath.normalize("NFC").toLowerCase();

class RecursiveWatcher {
	/**
	 * @param {string} rootPath a root path
	 */
	constructor(rootPath) {
		this.rootPath = rootPath;
		/** @type {Map<Watcher, string>} */
		this.mapWatcherToPath = new Map();
		/** @type {Map<string, WatcherSet>} */
		this.mapPathToWatchers = new Map();
		// watchers that keep the process running
		this.persistentWatchers = 0;
		/** @type {FSWatcher | undefined} */
		this.watcher = undefined;
		// fs.watch throws for a root that cannot be watched; the creator then
		// watches each directory directly
		const watcher = fs.watch(rootPath, {
			recursive: true,
		});
		this.watcher = watcher;
		const handleChangeEvent = createHandleChangeEvent(
			watcher,
			rootPath,
			(type, filename) => {
				if (!filename) {
					if (recursiveWatcherLogging) {
						process.stderr.write(
							`[watchpack] dispatch ${type} event in recursive watcher (${this.rootPath}) to all watchers\n`,
						);
					}
					for (const w of this.mapWatcherToPath.keys()) {
						w.emit("change", /** @type {EventType} */ (type));
					}
				} else {
					const dir = path.dirname(/** @type {string} */ (filename));
					const watchers = this.mapPathToWatchers.get(recursiveKey(dir));
					if (recursiveWatcherLogging) {
						process.stderr.write(
							`[watchpack] dispatch ${type} event in recursive watcher (${
								this.rootPath
							}) for '${filename}' to ${
								watchers ? watchers.size : 0
							} watchers\n`,
						);
					}
					if (watchers === undefined) return;
					for (const w of watchers) {
						w.emit(
							"change",
							/** @type {EventType} */ (type),
							path.basename(/** @type {string} */ (filename)),
						);
					}
				}
			},
		);
		watcher.on("change", handleChangeEvent);
		watcher.on("error", (error) => {
			for (const w of this.mapWatcherToPath.keys()) {
				w.emit("error", error);
			}
		});
		watcherCount++;
		streamRestarted();
		if (recursiveWatcherLogging) {
			process.stderr.write(
				`[watchpack] created recursive watcher at ${rootPath}\n`,
			);
		}
	}

	/**
	 * @param {string} filePath a file path
	 * @param {Watcher} watcher a watcher
	 */
	add(filePath, watcher) {
		underlyingWatcher.set(watcher, this);
		if (!this.mapWatcherToPath.has(watcher)) {
			if (watcher.persistent && this.persistentWatchers++ === 0) {
				setPersistent(this.watcher, true);
			} else if (this.mapWatcherToPath.size === 0) {
				setPersistent(this.watcher, false);
			}
		}
		const subpath = recursiveKey(
			filePath.slice(this.rootPath.length + 1) || ".",
		);
		this.mapWatcherToPath.set(watcher, filePath);
		const set = this.mapPathToWatchers.get(subpath);
		if (set === undefined) {
			const newSet = new Set();
			newSet.add(watcher);
			this.mapPathToWatchers.set(subpath, newSet);
		} else {
			set.add(watcher);
		}
	}

	/**
	 * @param {Watcher} watcher a watcher
	 */
	remove(watcher) {
		const filePath = this.mapWatcherToPath.get(watcher);
		if (filePath === undefined) return;
		if (watcher.persistent && --this.persistentWatchers === 0) {
			setPersistent(this.watcher, false);
		}
		const subpath = recursiveKey(
			filePath.slice(this.rootPath.length + 1) || ".",
		);
		this.mapWatcherToPath.delete(watcher);
		const set = /** @type {WatcherSet} */ (this.mapPathToWatchers.get(subpath));
		set.delete(watcher);
		if (set.size === 0) {
			this.mapPathToWatchers.delete(subpath);
		}
		if (this.mapWatcherToPath.size === 0) {
			recursiveWatchers.delete(this.rootPath);
			watcherCount--;
			if (this.watcher) {
				this.watcher.close();
				streamRestarted();
			}
			if (recursiveWatcherLogging) {
				process.stderr.write(
					`[watchpack] closed recursive watcher at ${this.rootPath}\n`,
				);
			}
		}
	}

	getWatchers() {
		return this.mapWatcherToPath;
	}
}

/**
 * @typedef {object} WatcherEvents
 * @property {(eventType: EventType, filename?: string) => void} change change event
 * @property {(err: unknown) => void} error error event
 * @property {() => void} rescan rescan event, when events may have been lost
 */

/**
 * @extends {EventEmitter<EventArguments<WatcherEvents>>}
 */
class Watcher extends EventEmitter {
	/**
	 * @param {boolean=} persistent false when the watcher must not keep the process running
	 */
	constructor(persistent = true) {
		super();
		this.persistent = persistent;
	}

	close() {
		activeWatchers.delete(this);
		if (pendingWatchers.has(this)) {
			pendingWatchers.delete(this);
			return;
		}
		const watcher = underlyingWatcher.get(this);
		/** @type {RecursiveWatcher | DirectWatcher} */
		(watcher).remove(this);
		underlyingWatcher.delete(this);
	}
}

/**
 * @param {string} filePath a file path
 * @returns {DirectWatcher} a directory watcher
 */
const createDirectWatcher = (filePath) => {
	const existing = directWatchers.get(filePath);
	if (existing !== undefined) return existing;
	const w = new DirectWatcher(filePath);
	directWatchers.set(filePath, w);
	return w;
};

/**
 * @param {string} rootPath a root path
 * @returns {RecursiveWatcher | null} a recursive watcher, null when the root cannot be watched
 */
const createRecursiveWatcher = (rootPath) => {
	const existing = recursiveWatchers.get(rootPath);
	if (existing !== undefined) return existing;
	let w;
	try {
		w = new RecursiveWatcher(rootPath);
	} catch (_err) {
		// e.g. a merge root that does not exist or cannot be read
		return null;
	}
	recursiveWatchers.set(rootPath, w);
	return w;
};

/**
 * @param {string} target a path
 * @returns {boolean} true when the path is a symlink
 */
const isSymlink = (target) => {
	try {
		return fs.lstatSync(target).isSymbolicLink();
	} catch (_err) {
		return false;
	}
};

const execute = () => {
	/** @type {Map<string, Watcher[] | Watcher>} */
	const map = new Map();
	/**
	 * @param {Watcher} watcher a watcher
	 * @param {string} filePath a file path
	 */
	const addWatcher = (watcher, filePath) => {
		const entry = map.get(filePath);
		if (entry === undefined) {
			map.set(filePath, watcher);
		} else if (Array.isArray(entry)) {
			entry.push(watcher);
		} else {
			map.set(filePath, [entry, watcher]);
		}
	};
	for (const [watcher, filePath] of pendingWatchers) {
		addWatcher(watcher, filePath);
	}
	pendingWatchers.clear();

	// Fast case when we are not reaching the limit
	if (!SUPPORTS_RECURSIVE_WATCHING || watcherLimit - watcherCount >= map.size) {
		// Create watchers for all entries in the map
		for (const [filePath, entry] of map) {
			const w = createDirectWatcher(filePath);
			if (Array.isArray(entry)) {
				for (const item of entry) w.add(item);
			} else {
				w.add(entry);
			}
		}
		return;
	}

	// Reconsider existing watchers to improving watch plan
	for (const watcher of recursiveWatchers.values()) {
		for (const [w, filePath] of watcher.getWatchers()) {
			addWatcher(w, filePath);
		}
	}
	for (const watcher of directWatchers.values()) {
		for (const w of watcher.getWatchers()) {
			addWatcher(w, watcher.filePath);
		}
	}

	// Merge map entries to keep watcher limit
	// Create a 10% buffer to be able to enter fast case more often
	const plan = reducePlan(map, watcherLimit * 0.9, isSymlink);

	// Update watchers for all entries in the map
	for (const [filePath, entry] of plan) {
		if (entry.size === 1) {
			for (const [watcher, filePath] of entry) {
				const w = createDirectWatcher(filePath);
				const old = underlyingWatcher.get(watcher);
				if (old === w) continue;
				w.add(watcher);
				if (old !== undefined) old.remove(watcher);
			}
		} else {
			const filePaths = new Set(entry.values());
			const w = filePaths.size > 1 ? createRecursiveWatcher(filePath) : null;
			if (w !== null) {
				for (const [watcher, watcherPath] of entry) {
					const old = underlyingWatcher.get(watcher);
					if (old === w) continue;
					w.add(watcherPath, watcher);
					if (old !== undefined) old.remove(watcher);
				}
			} else {
				// one directory, or a merge root that cannot be watched: watch
				// each directory directly
				for (const [watcher, watcherPath] of entry) {
					const w = createDirectWatcher(watcherPath);
					const old = underlyingWatcher.get(watcher);
					if (old === w) continue;
					w.add(watcher);
					if (old !== undefined) old.remove(watcher);
				}
			}
		}
	}
};

const executeScheduledWatchers = () => {
	executeScheduled = false;
	if (pendingWatchers.size > 0) execute();
};

module.exports.Watcher = Watcher;

/**
 * @param {() => void} fn a function
 */
module.exports.batch = (fn) => {
	isBatch = true;
	try {
		fn();
	} finally {
		isBatch = false;
		execute();
	}
};

module.exports.createHandleChangeEvent = createHandleChangeEvent;

module.exports.getNumberOfWatchers = () => watcherCount;

/**
 * @param {string} filePath a file path
 * @param {boolean=} persistent false when the watcher must not keep the process running
 * @returns {Watcher} watcher
 */
module.exports.watch = (filePath, persistent = true) => {
	const watcher = new Watcher(persistent);
	activeWatchers.add(watcher);
	// Find an existing watcher
	const directWatcher = directWatchers.get(filePath);
	if (directWatcher !== undefined) {
		directWatcher.add(watcher);
		return watcher;
	}
	// Only platforms with recursive fs.watch ever populate recursiveWatchers,
	// so skip the entire parent walk when the map is empty (always the case
	// on Linux and the common case before the watcher limit is reached).
	if (recursiveWatchers.size !== 0) {
		let current = filePath;
		for (;;) {
			const recursiveWatcher = recursiveWatchers.get(current);
			if (recursiveWatcher !== undefined) {
				recursiveWatcher.add(filePath, watcher);
				return watcher;
			}
			const parent = path.dirname(current);
			if (parent === current) break;
			current = parent;
		}
	}
	// Queue up watcher for creation
	pendingWatchers.set(watcher, filePath);
	if (!isBatch) {
		if (!SUPPORTS_RECURSIVE_WATCHING) {
			execute();
		} else if (!executeScheduled) {
			// A scan finds the subdirectories of a directory in one go, which
			// each start a watcher: planning them together on the next tick
			// (before their scans start) avoids starting direct watchers that
			// a recursive one replaces at once, which is slow to undo on macOS
			executeScheduled = true;
			process.nextTick(executeScheduledWatchers);
		}
	}
	return watcher;
};

module.exports.watcherLimit = watcherLimit;
