/*
	MIT License http://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const { EventEmitter } = require("events");
const fs = require("graceful-fs");
const LinkResolver = require("./LinkResolver");
const getWatcherManager = require("./getWatcherManager");
const globToRegExp = require("./util/globToRegExp");
const watchEventSource = require("./watchEventSource");

/** @typedef {import("./getWatcherManager").WatcherManager} WatcherManager */
/** @typedef {import("./DirectoryWatcher")} DirectoryWatcher */
/** @typedef {import("./DirectoryWatcher").DirectoryWatcherEvents} DirectoryWatcherEvents */
/** @typedef {import("./DirectoryWatcher").FileWatcherEvents} FileWatcherEvents */
/** @typedef {import("./DirectoryWatcher").ChangeKind} ChangeKind */
/** @typedef {import("./DirectoryWatcher").FileChangeKind} FileChangeKind */

// eslint-disable-next-line jsdoc/reject-any-type
/** @typedef {Record<string, (...args: any[]) => any>} EventMap */

/**
 * @template {EventMap} T
 * @typedef {import("./DirectoryWatcher").Watcher<T>} Watcher
 */

/** @typedef {(item: string) => boolean} IgnoredFunction */
/** @typedef {(string | RegExp)[] | RegExp | string | IgnoredFunction} Ignored */

/**
 * @typedef {object} WatcherOptions
 * @property {boolean=} followSymlinks true when need to resolve symlinks and watch symlink and real file, otherwise false
 * @property {Ignored=} ignored ignore some files from watching (glob pattern or regexp)
 * @property {number | boolean=} poll true when need to enable polling mode for watching, otherwise false
 */

/** @typedef {{ stabilityThreshold?: number, pollInterval?: number }} AwaitWriteFinishOptions */
/** @typedef {WatcherOptions & { aggregateTimeout?: number, awaitWriteFinish?: boolean | AwaitWriteFinishOptions }} WatchOptions */

/**
 * @typedef {object} NormalizedWatchOptions
 * @property {boolean} followSymlinks true when need to resolve symlinks and watch symlink and real file, otherwise false
 * @property {IgnoredFunction} ignored ignore some files from watching (glob pattern or regexp)
 * @property {number | boolean=} poll true when need to enable polling mode for watching, otherwise false
 */

/** @typedef {`scan (${string})` | "change" | "rename" | `watch ${string}` | `directory-removed ${string}`} EventType */
/** @typedef {{ safeTime: number, timestamp: number, accuracy: number }} Entry */
/** @typedef {{ safeTime: number }} OnlySafeTimeEntry */

// eslint-disable-next-line jsdoc/ts-no-empty-object-type
/** @typedef {{  }} ExistenceOnlyTimeEntry */
/** @typedef {Map<string, Entry | OnlySafeTimeEntry | ExistenceOnlyTimeEntry | null>} TimeInfoEntries */
/** @typedef {Set<string>} Changes */
/** @typedef {Set<string>} Removals */
/** @typedef {{ changes: Changes, removals: Removals }} Aggregated */
/** @typedef {{ files?: Iterable<string>, directories?: Iterable<string>, missing?: Iterable<string>, startTime?: number }} WatchMethodOptions */
/** @typedef {Record<string, number>} Times */
/** @typedef {{ startTime?: number }} WatchPathsOptions */
/** @typedef {{ item: string, mtime: number, file: string, type: EventType, kind: ChangeKind, size: number, fileMtime: number, gone: boolean, since: number, writes: number, timer: NodeJS.Timeout | undefined }} PendingWrite */

/**
 * @param {unknown} value value
 * @returns {value is Iterable<string>} true when iterable
 */
const isIterable = (value) =>
	(typeof value === "object" || typeof value === "function") &&
	value !== null &&
	typeof (/** @type {Iterable<string>} */ (value)[Symbol.iterator]) ===
		"function";

/**
 * Sorts plain paths by what they are now: a file, a directory or missing.
 * @param {string | Iterable<string>} paths one path or a list of them
 * @returns {{ files: string[], directories: string[], missing: string[] }} the paths by kind
 */
const sortPaths = (paths) => {
	/** @type {string[]} */
	const files = [];
	/** @type {string[]} */
	const directories = [];
	/** @type {string[]} */
	const missing = [];
	for (const item of typeof paths === "string" ? [paths] : paths) {
		let stat;
		try {
			stat = fs.statSync(item);
		} catch (_err) {
			missing.push(item);
			continue;
		}
		(stat.isDirectory() ? directories : files).push(item);
	}
	return { files, directories, missing };
};

/**
 * @param {MapIterator<WatchpackFileWatcher> | MapIterator<WatchpackDirectoryWatcher>} watchers watchers
 * @param {Set<DirectoryWatcher>} set set
 */
function addWatchersToSet(watchers, set) {
	for (const ww of watchers) {
		// Set.add is already idempotent, so skip the redundant has() probe.
		set.add(ww.watcher.directoryWatcher);
	}
}

/**
 * @param {string} ignored ignored
 * @returns {string | undefined} resolved global to regexp
 */
const stringToRegexp = (ignored) => {
	if (ignored.length === 0) {
		return;
	}
	return `^${globToRegExp(ignored)}(?:$|\\/)`;
};

/**
 * Normalizes path separators for regex testing. `String.prototype.replace`
 * always allocates a new string, even when the pattern finds nothing; for
 * POSIX paths (the common case) that allocation is pure overhead. Check for
 * a backslash with `indexOf` first so we skip the copy on paths that are
 * already normalized.
 * @param {string} item item
 * @returns {string} item with backslashes normalized to forward slashes
 */
const normalizeSeparators = (item) =>
	item.includes("\\") ? item.replace(/\\/g, "/") : item;

/**
 * @param {Ignored=} ignored ignored
 * @returns {(item: string) => boolean} ignored to function
 */
const ignoredToFunction = (ignored) => {
	if (Array.isArray(ignored)) {
		/** @type {string[]} */
		const stringRegexps = [];
		/** @type {RegExp[]} */
		const regexps = [];
		for (const item of ignored) {
			if (item instanceof RegExp) {
				regexps.push(item);
			} else {
				const stringRegexp = stringToRegexp(item);
				if (stringRegexp) stringRegexps.push(stringRegexp);
			}
		}
		if (stringRegexps.length === 0 && regexps.length === 0) {
			return () => false;
		}
		if (stringRegexps.length > 0) {
			regexps.push(new RegExp(stringRegexps.join("|")));
		}
		return (item) => {
			const normalized = normalizeSeparators(item);
			return regexps.some((regexp) => regexp.test(normalized));
		};
	} else if (typeof ignored === "string") {
		const stringRegexp = stringToRegexp(ignored);
		if (!stringRegexp) {
			return () => false;
		}
		const regexp = new RegExp(stringRegexp);
		return (item) => regexp.test(normalizeSeparators(item));
	} else if (ignored instanceof RegExp) {
		return (item) => ignored.test(normalizeSeparators(item));
	} else if (typeof ignored === "function") {
		return ignored;
	} else if (ignored) {
		throw new Error(`Invalid option for 'ignored': ${ignored}`);
	} else {
		return () => false;
	}
};

/**
 * @param {WatchOptions} options options
 * @returns {NormalizedWatchOptions} normalized options
 */
const normalizeOptions = (options) => ({
	followSymlinks: Boolean(options.followSymlinks),
	ignored: ignoredToFunction(options.ignored),
	poll: options.poll,
});

const normalizeCache = new WeakMap();
/**
 * @param {WatchOptions} options options
 * @returns {NormalizedWatchOptions} normalized options
 */
const cachedNormalizeOptions = (options) => {
	const cacheEntry = normalizeCache.get(options);
	if (cacheEntry !== undefined) return cacheEntry;
	const normalized = normalizeOptions(options);
	normalizeCache.set(options, normalized);
	return normalized;
};

// The listeners are shared by all watchers, rather than closures per watcher:
// a watcher carries what they forward to in `owner`. Thousands of files are
// often watched.

/**
 * @this {Watcher<FileWatcherEvents>}
 * @param {EventType} type event type
 */
function fileInitialMissing(type) {
	const { watchpack, files } = /** @type {WatchpackFileWatcher} */ (this.owner);
	for (const file of files) {
		if (!watchpack._missing.has(file)) {
			watchpack._onRemove(file, file, type);
		}
	}
}

/**
 * @this {Watcher<FileWatcherEvents>}
 * @param {number} mtime mtime
 * @param {EventType} type event type
 * @param {boolean} initial true when found by the initial scan
 * @param {FileChangeKind} kind "add" when the file appeared, "change" otherwise
 */
function fileChange(mtime, type, initial, kind) {
	const { watchpack, files } = /** @type {WatchpackFileWatcher} */ (this.owner);
	for (const file of files) {
		watchpack._onChange(file, mtime, file, type, kind);
	}
}

/**
 * @this {Watcher<FileWatcherEvents>}
 * @param {EventType} type event type
 */
function fileRemove(type) {
	const { watchpack, files } = /** @type {WatchpackFileWatcher} */ (this.owner);
	for (const file of files) {
		watchpack._onRemove(file, file, type);
	}
}

class WatchpackFileWatcher {
	/**
	 * @param {Watchpack} watchpack watchpack
	 * @param {Watcher<FileWatcherEvents>} watcher watcher
	 * @param {string | string[]} files files
	 */
	constructor(watchpack, watcher, files) {
		this.watchpack = watchpack;
		/** @type {string[]} */
		this.files = Array.isArray(files) ? files : [files];
		this.watcher = watcher;
		watcher.owner = this;
		watcher.on("initial-missing", fileInitialMissing);
		watcher.on("change", fileChange);
		watcher.on("remove", fileRemove);
	}

	/**
	 * @param {string | string[]} files files
	 */
	update(files) {
		if (!Array.isArray(files)) {
			if (this.files.length !== 1) {
				this.files = [files];
			} else if (this.files[0] !== files) {
				this.files[0] = files;
			}
		} else {
			this.files = files;
		}
	}

	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err, seen) {
		return this.watchpack._onError(err, seen);
	}

	close() {
		// Detach forwarding first: the shared DirectoryWatcher may still have
		// events queued for this subscription (e.g. "initial-missing")
		this.watcher.removeAllListeners("initial-missing");
		this.watcher.removeAllListeners("change");
		this.watcher.removeAllListeners("remove");
		this.watcher.close();
	}
}

/**
 * @this {Watcher<DirectoryWatcherEvents>}
 * @param {EventType} type event type
 */
function directoryInitialMissing(type) {
	const { watchpack, directories } = /** @type {WatchpackDirectoryWatcher} */ (
		this.owner
	);
	for (const item of directories) {
		watchpack._onRemove(item, item, type);
	}
}

/**
 * @this {Watcher<DirectoryWatcherEvents>}
 * @param {string} file file
 * @param {number | null} mtime mtime, null for a removal
 * @param {EventType} type event type
 * @param {boolean} initial true when found by the initial scan
 * @param {ChangeKind} kind what happened to the file or directory
 */
function directoryChange(file, mtime, type, initial, kind) {
	const { watchpack, directories } = /** @type {WatchpackDirectoryWatcher} */ (
		this.owner
	);
	for (const item of directories) {
		// null for a removal, as before
		watchpack._onChange(item, /** @type {number} */ (mtime), file, type, kind);
	}
}

/**
 * @this {Watcher<DirectoryWatcherEvents>}
 * @param {EventType} type event type
 */
function directoryRemove(type) {
	const { watchpack, directories } = /** @type {WatchpackDirectoryWatcher} */ (
		this.owner
	);
	for (const item of directories) {
		watchpack._onRemove(item, item, type);
	}
}

class WatchpackDirectoryWatcher {
	/**
	 * @param {Watchpack} watchpack watchpack
	 * @param {Watcher<DirectoryWatcherEvents>} watcher watcher
	 * @param {string} directories directories
	 */
	constructor(watchpack, watcher, directories) {
		this.watchpack = watchpack;
		/** @type {string[]} */
		this.directories = Array.isArray(directories) ? directories : [directories];
		this.watcher = watcher;
		watcher.owner = this;
		watcher.on("initial-missing", directoryInitialMissing);
		watcher.on("change", directoryChange);
		watcher.on("remove", directoryRemove);
	}

	/**
	 * @param {string | string[]} directories directories
	 */
	update(directories) {
		if (!Array.isArray(directories)) {
			if (this.directories.length !== 1) {
				this.directories = [directories];
			} else if (this.directories[0] !== directories) {
				this.directories[0] = directories;
			}
		} else {
			this.directories = directories;
		}
	}

	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err, seen) {
		return this.watchpack._onError(err, seen);
	}

	close() {
		// Detach forwarding first: the shared DirectoryWatcher may still have
		// events queued for this subscription (e.g. "initial-missing")
		this.watcher.removeAllListeners("initial-missing");
		this.watcher.removeAllListeners("change");
		this.watcher.removeAllListeners("remove");
		this.watcher.close();
	}
}

/**
 * @typedef {object} WatchpackEvents
 * @property {(file: string, mtime: number, type: EventType, kind: ChangeKind) => void} change change event, `kind` tells what happened
 * @property {(file: string, type: EventType) => void} remove remove event
 * @property {(changes: Changes, removals: Removals) => void} aggregated aggregated event
 * @property {() => void} ready ready event, once the initial scans of a `watch()` call are done
 * @property {(err: unknown) => void} error error event, for watcher and scan errors, which are logged when no listener is attached
 */

/**
 * @extends {EventEmitter<{ [K in keyof WatchpackEvents]: Parameters<WatchpackEvents[K]> }>}
 */
class Watchpack extends EventEmitter {
	/**
	 * @param {WatchOptions=} options options
	 */
	constructor(options = {}) {
		super();
		if (!options) options = {};
		/** @type {WatchOptions} */
		this.options = options;
		this.aggregateTimeout =
			typeof options.aggregateTimeout === "number"
				? options.aggregateTimeout
				: 200;
		/** @type {NormalizedWatchOptions} */
		this.watcherOptions = cachedNormalizeOptions(options);
		/** @type {WatcherManager} */
		this.watcherManager = getWatcherManager(this.watcherOptions);
		/** @type {Map<string, WatchpackFileWatcher>} */
		this.fileWatchers = new Map();
		/** @type {Map<string, WatchpackDirectoryWatcher>} */
		this.directoryWatchers = new Map();
		/** @type {Set<string>} */
		this._missing = new Set();
		this.startTime = undefined;
		this.paused = false;
		/** @type {Changes} */
		this.aggregatedChanges = new Set();
		/** @type {Removals} */
		this.aggregatedRemovals = new Set();
		/** @type {undefined | NodeJS.Timeout} */
		this.aggregateTimer = undefined;
		this._onTimeout = this._onTimeout.bind(this);
		const { awaitWriteFinish } = options;
		/** @type {AwaitWriteFinishOptions} */
		const awaitWriteFinishOptions =
			typeof awaitWriteFinish === "object" ? awaitWriteFinish : {};
		/** @type {{ stabilityThreshold: number, pollInterval: number } | undefined} */
		this._awaitWriteFinish = awaitWriteFinish
			? {
					// only absent settings take the defaults: zero is a setting too
					stabilityThreshold:
						typeof awaitWriteFinishOptions.stabilityThreshold === "number"
							? awaitWriteFinishOptions.stabilityThreshold
							: 2000,
					pollInterval:
						typeof awaitWriteFinishOptions.pollInterval === "number"
							? awaitWriteFinishOptions.pollInterval
							: 100,
				}
			: undefined;
		/** @type {Map<string, PendingWrite> | undefined} */
		this._pendingWrites = undefined;
		// counts `watch()` calls: only the latest one emits "ready"
		this._watchId = 0;
		// a readiness check is scheduled for the next tick
		this._readyScheduled = false;
		// a readiness check waits for directory watchers
		this._readyWaiting = false;
		// the `watch()` call `ready` was emitted for
		this._readyEmitted = 0;
	}

	/**
	 * @overload
	 * @param {string | Iterable<string>} arg1 paths, each watched as the file, directory or missing path it is
	 * @param {WatchPathsOptions=} arg2 options
	 * @returns {void}
	 */
	/**
	 * @overload
	 * @param {Iterable<string>} arg1 files
	 * @param {Iterable<string>} arg2 directories
	 * @param {number=} arg3 startTime
	 * @returns {void}
	 */
	/**
	 * @overload
	 * @param {WatchMethodOptions} arg1 watch options
	 * @returns {void}
	 */
	/**
	 * @param {string | Iterable<string> | WatchMethodOptions} arg1 paths, files or watch options
	 * @param {Iterable<string> | WatchPathsOptions=} arg2 directories or options
	 * @param {number=} arg3 startTime
	 * @returns {void}
	 */
	watch(arg1, arg2, arg3) {
		/** @type {Iterable<string> | undefined} */
		let files;
		/** @type {Iterable<string> | undefined} */
		let directories;
		/** @type {Iterable<string> | undefined} */
		let missing;
		/** @type {number | undefined} */
		let startTime;
		if (typeof arg1 === "string" || (isIterable(arg1) && !isIterable(arg2))) {
			({ files, directories, missing } = sortPaths(arg1));
			({ startTime } = /** @type {WatchPathsOptions} */ (arg2 || {}));
		} else if (!arg2) {
			({
				files = [],
				directories = [],
				missing = [],
				startTime,
			} = /** @type {WatchMethodOptions} */ (arg1));
		} else {
			files = /** @type {Iterable<string>} */ (arg1);
			directories = /** @type {Iterable<string>} */ (arg2);
			missing = [];
			startTime = /** @type {number} */ (arg3);
		}
		this.paused = false;
		// first: closing the watchers of the previous call can complete its
		// readiness check, which must not count as ready for this call
		this._watchId++;
		const { fileWatchers, directoryWatchers } = this;
		const { ignored } = this.watcherOptions;
		/**
		 * @param {string} path path
		 * @returns {boolean} true when need to filter, otherwise false
		 */
		const filter = (path) => !ignored(path);
		/**
		 * @template K, V
		 * @param {Map<K, V | V[]>} map map
		 * @param {K} key key
		 * @param {V} item item
		 */
		const addToMap = (map, key, item) => {
			const list = map.get(key);
			if (list === undefined) {
				map.set(key, item);
			} else if (Array.isArray(list)) {
				list.push(item);
			} else {
				map.set(key, [list, item]);
			}
		};
		const fileWatchersNeeded = new Map();
		const directoryWatchersNeeded = new Map();
		/** @type {Set<string>} */
		const missingFiles = new Set();
		if (this.watcherOptions.followSymlinks) {
			const resolver = new LinkResolver();
			for (const file of files) {
				if (filter(file)) {
					for (const innerFile of resolver.resolve(file)) {
						if (file === innerFile || filter(innerFile)) {
							addToMap(fileWatchersNeeded, innerFile, file);
						}
					}
				}
			}
			for (const file of missing) {
				if (filter(file)) {
					for (const innerFile of resolver.resolve(file)) {
						if (file === innerFile || filter(innerFile)) {
							missingFiles.add(file);
							addToMap(fileWatchersNeeded, innerFile, file);
						}
					}
				}
			}
			for (const dir of directories) {
				if (filter(dir)) {
					let first = true;
					for (const innerItem of resolver.resolve(dir)) {
						if (filter(innerItem)) {
							addToMap(
								first ? directoryWatchersNeeded : fileWatchersNeeded,
								innerItem,
								dir,
							);
						}
						first = false;
					}
				}
			}
		} else {
			for (const file of files) {
				if (filter(file)) {
					addToMap(fileWatchersNeeded, file, file);
				}
			}
			for (const file of missing) {
				if (filter(file)) {
					missingFiles.add(file);
					addToMap(fileWatchersNeeded, file, file);
				}
			}
			for (const dir of directories) {
				if (filter(dir)) {
					addToMap(directoryWatchersNeeded, dir, dir);
				}
			}
		}
		// Update existing watchers and collect unneeded old watchers. These
		// are closed once the new watchers exist, so a directory watcher that
		// both use is kept with what it knows, e.g. a file removed meanwhile.
		/** @type {(WatchpackFileWatcher | WatchpackDirectoryWatcher)[]} */
		const unneeded = [];
		for (const [key, w] of fileWatchers) {
			const needed = fileWatchersNeeded.get(key);
			if (needed === undefined) {
				unneeded.push(w);
				fileWatchers.delete(key);
			} else {
				w.update(needed);
				fileWatchersNeeded.delete(key);
			}
		}
		for (const [key, w] of directoryWatchers) {
			const needed = directoryWatchersNeeded.get(key);
			if (needed === undefined) {
				unneeded.push(w);
				directoryWatchers.delete(key);
			} else {
				w.update(needed);
				directoryWatchersNeeded.delete(key);
			}
		}
		// Create new watchers and install handlers on these watchers
		watchEventSource.batch(() => {
			for (const [key, files] of fileWatchersNeeded) {
				const watcher = this.watcherManager.watchFile(key, startTime);
				if (watcher) {
					fileWatchers.set(key, new WatchpackFileWatcher(this, watcher, files));
				}
			}
			for (const [key, directories] of directoryWatchersNeeded) {
				const watcher = this.watcherManager.watchDirectory(key, startTime);
				if (watcher) {
					directoryWatchers.set(
						key,
						new WatchpackDirectoryWatcher(this, watcher, directories),
					);
				}
			}
			for (const w of unneeded) w.close();
		});
		this._dropUnwatchedWrites();
		this._missing = missingFiles;
		this.startTime = startTime;
		this._waitForReady();
	}

	/**
	 * Emits "ready" once the directory watchers of the latest `watch()` call
	 * have done their initial scans, including the nested directories.
	 */
	_waitForReady() {
		// one check for all `watch()` calls of a tick: watching many paths
		// over and over would otherwise wait on each watcher once per call
		if (this._readyScheduled) return;
		this._readyScheduled = true;
		process.nextTick(() => {
			this._readyScheduled = false;
			this._checkReady();
		});
	}

	_checkReady() {
		// a running check starts over for the latest `watch()` once it is done
		if (this.paused || this._readyWaiting) return;
		this._readyWaiting = true;
		const watchId = this._watchId;
		/** @type {Set<DirectoryWatcher>} */
		const directoryWatchers = new Set();
		addWatchersToSet(this.fileWatchers.values(), directoryWatchers);
		addWatchersToSet(this.directoryWatchers.values(), directoryWatchers);
		let pending = directoryWatchers.size + 1;
		const done = () => {
			if (--pending !== 0) return;
			this._readyWaiting = false;
			if (watchId !== this._watchId) {
				this._waitForReady();
				return;
			}
			// always async, never inside `watch()` or `close()` of a watcher:
			// a listener added right after `watch()` still hears it
			process.nextTick(() => {
				if (
					watchId === this._watchId &&
					!this.paused &&
					this._readyEmitted !== watchId
				) {
					this._readyEmitted = watchId;
					this.emit("ready");
				}
			});
		};
		for (const w of directoryWatchers) w.whenReady(done);
		done();
	}

	close() {
		this.paused = true;
		if (this.aggregateTimer) {
			clearTimeout(this.aggregateTimer);
			this.aggregateTimer = undefined;
		}
		this._flushPendingWrites();
		for (const w of this.fileWatchers.values()) w.close();
		for (const w of this.directoryWatchers.values()) w.close();
		this.fileWatchers.clear();
		this.directoryWatchers.clear();
	}

	pause() {
		this.paused = true;
		if (this.aggregateTimer) {
			clearTimeout(this.aggregateTimer);
			this.aggregateTimer = undefined;
		}
		this._flushPendingWrites();
	}

	/**
	 * @returns {Record<string, number>} times
	 */
	getTimes() {
		/** @type {Set<DirectoryWatcher>} */
		const directoryWatchers = new Set();
		addWatchersToSet(this.fileWatchers.values(), directoryWatchers);
		addWatchersToSet(this.directoryWatchers.values(), directoryWatchers);
		/** @type {Record<string, number>} */
		const obj = Object.create(null);
		for (const w of directoryWatchers) {
			// getTimes() returns a prototype-less object, so for...in is safe
			// and avoids the throwaway array that Object.keys would allocate.
			const times = w.getTimes();
			for (const file in times) obj[file] = times[file];
		}
		return obj;
	}

	/**
	 * @returns {TimeInfoEntries} time info entries
	 */
	getTimeInfoEntries() {
		/** @type {TimeInfoEntries} */
		const map = new Map();
		this.collectTimeInfoEntries(map, map);
		return map;
	}

	/**
	 * @param {TimeInfoEntries} fileTimestamps file timestamps
	 * @param {TimeInfoEntries} directoryTimestamps directory timestamps
	 */
	collectTimeInfoEntries(fileTimestamps, directoryTimestamps) {
		/** @type {Set<DirectoryWatcher>} */
		const allWatchers = new Set();
		addWatchersToSet(this.fileWatchers.values(), allWatchers);
		addWatchersToSet(this.directoryWatchers.values(), allWatchers);
		for (const w of allWatchers) {
			w.collectTimeInfoEntries(fileTimestamps, directoryTimestamps);
		}
	}

	/**
	 * @returns {Aggregated} aggregated info
	 */
	getAggregated() {
		if (this.aggregateTimer) {
			clearTimeout(this.aggregateTimer);
			this.aggregateTimer = undefined;
		}
		const changes = this.aggregatedChanges;
		const removals = this.aggregatedRemovals;
		this.aggregatedChanges = new Set();
		this.aggregatedRemovals = new Set();
		return { changes, removals };
	}

	/**
	 * Emits an error to the `error` listeners, once per error even when several
	 * subscriptions of this instance share the directory watcher that failed.
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	_onError(err, seen) {
		if (this.listenerCount("error") === 0) return false;
		if (!seen.has(this)) {
			seen.add(this);
			this.emit("error", err);
		}
		return true;
	}

	/**
	 * @param {string} item item
	 * @param {number} mtime mtime
	 * @param {string} file file
	 * @param {EventType} type type
	 * @param {ChangeKind} kind what happened to the file or directory
	 */
	_onChange(item, mtime, file, type, kind) {
		file = file || item;
		if (this._awaitWriteFinish !== undefined && !this.paused) {
			const key = `${item}\0${file}`;
			if (this._pendingWrites === undefined) this._pendingWrites = new Map();
			const pending = this._pendingWrites.get(key);
			if (kind === "add" || kind === "change") {
				if (pending !== undefined) {
					// still being written: report once it is done, judged by what is
					// seen from now on
					pending.mtime = Math.max(pending.mtime, mtime);
					pending.type = type;
					pending.since = Date.now();
					pending.writes++;
					// it is back: what a check saw of it being gone is out of date
					pending.gone = false;
					return;
				}
				this._waitForWriteFinish(key, item, mtime, file, type, kind);
				return;
			}
			if (pending !== undefined) {
				this._dropPendingWrite(key, pending);
				// it came and went before it was reported
				if (pending.kind === "add" && kind === "unlink") return;
			}
		}
		this._reportChange(item, mtime, file, type, kind);
	}

	/**
	 * @param {string} item item
	 * @param {number} mtime mtime
	 * @param {string} file file
	 * @param {EventType} type type
	 * @param {ChangeKind} kind what happened to the file or directory
	 */
	_reportChange(item, mtime, file, type, kind) {
		if (!this.paused) {
			this.emit("change", file, mtime, type, kind);
			// a listener may have closed or paused this watcher
			if (!this.paused) this._scheduleAggregated();
		}
		this.aggregatedRemovals.delete(item);
		this.aggregatedChanges.add(item);
	}

	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @param {EventType} type type
	 */
	_onRemove(item, file, type) {
		file = file || item;
		// what was being written in it is gone with it
		if (this._pendingWrites !== undefined) this._dropPendingWritesOf(item);
		if (!this.paused) {
			this.emit("remove", file, type);
			// a listener may have closed or paused this watcher
			if (!this.paused) this._scheduleAggregated();
		}
		this.aggregatedChanges.delete(item);
		this.aggregatedRemovals.add(item);
	}

	/**
	 * With the `awaitWriteFinish` option, holds back an added or changed file
	 * until its size and mtime stop changing for `stabilityThreshold` ms.
	 * @param {string} key item and file
	 * @param {string} item item
	 * @param {number} mtime mtime
	 * @param {string} file file
	 * @param {EventType} type type
	 * @param {ChangeKind} kind "add" or "change"
	 */
	_waitForWriteFinish(key, item, mtime, file, type, kind) {
		const { stabilityThreshold, pollInterval } =
			/** @type {{ stabilityThreshold: number, pollInterval: number }} */ (
				this._awaitWriteFinish
			);
		const pendingWrites = /** @type {Map<string, PendingWrite>} */ (
			this._pendingWrites
		);
		/** @type {PendingWrite} */
		const pending = {
			item,
			mtime,
			file,
			type,
			kind,
			size: -1,
			fileMtime: -1,
			gone: false,
			since: Date.now(),
			writes: 0,
			timer: undefined,
		};
		// a symlink that is not followed is watched itself, dangling or not
		const stat = this.watcherOptions.followSymlinks ? fs.stat : fs.lstat;
		const check = () => {
			pending.timer = undefined;
			const { writes } = pending;
			stat(file, (err, stats) => {
				// reported, dropped or flushed meanwhile
				if (pendingWrites.get(key) !== pending) return;
				if (pending.writes !== writes) {
					// written again meanwhile: what was seen can be outdated
					pending.timer = setTimeout(check, pollInterval);
					return;
				}
				const now = Date.now();
				if (err) {
					if (err.code !== "ENOENT") {
						// cannot be checked: report the change as it is
						pendingWrites.delete(key);
						this._reportPendingWrite(pending);
						return;
					}
					// gone: wait for its removal event, which drops it, or for it
					// to come back
					if (!pending.gone) {
						pending.gone = true;
						// it is not the same file when it comes back
						pending.size = -1;
						pending.since = now;
					} else if (now - pending.since >= stabilityThreshold) {
						pendingWrites.delete(key);
						return;
					}
					pending.timer = setTimeout(check, pollInterval);
					return;
				}
				pending.gone = false;
				if (
					!stats.isDirectory() &&
					(stats.size !== pending.size || stats.mtimeMs !== pending.fileMtime)
				) {
					pending.size = stats.size;
					pending.fileMtime = stats.mtimeMs;
					pending.since = now;
					// the newest write is the one reported
					pending.mtime = Math.max(pending.mtime, stats.mtimeMs);
				} else if (
					stats.isDirectory() ||
					now - pending.since >= stabilityThreshold
				) {
					pendingWrites.delete(key);
					this._reportPendingWrite(pending);
					return;
				}
				pending.timer = setTimeout(check, pollInterval);
			});
		};
		pendingWrites.set(key, pending);
		check();
	}

	/**
	 * @param {PendingWrite} pending a held back change
	 */
	_reportPendingWrite(pending) {
		this._reportChange(
			pending.item,
			pending.mtime,
			pending.file,
			pending.type,
			pending.kind,
		);
	}

	/**
	 * @param {string} key item and file
	 * @param {PendingWrite} pending a held back change
	 */
	_dropPendingWrite(key, pending) {
		if (pending.timer !== undefined) clearTimeout(pending.timer);
		/** @type {Map<string, PendingWrite>} */ (this._pendingWrites).delete(key);
	}

	/**
	 * @param {string} item item
	 */
	_dropPendingWritesOf(item) {
		const pendingWrites = /** @type {Map<string, PendingWrite>} */ (
			this._pendingWrites
		);
		for (const [key, pending] of pendingWrites) {
			if (pending.item === item) this._dropPendingWrite(key, pending);
		}
	}

	/**
	 * Drops the held back changes of items that are not watched anymore.
	 */
	_dropUnwatchedWrites() {
		const pendingWrites = this._pendingWrites;
		if (pendingWrites === undefined || pendingWrites.size === 0) return;
		/** @type {Set<string>} */
		const items = new Set();
		for (const w of this.fileWatchers.values()) {
			for (const file of w.files) items.add(file);
		}
		for (const w of this.directoryWatchers.values()) {
			for (const directory of w.directories) items.add(directory);
		}
		for (const [key, pending] of pendingWrites) {
			if (!items.has(pending.item)) this._dropPendingWrite(key, pending);
		}
	}

	/**
	 * Records the held back changes at once, so a paused or closed watcher
	 * still knows them.
	 */
	_flushPendingWrites() {
		const pendingWrites = this._pendingWrites;
		if (pendingWrites === undefined) return;
		const pendings = [...pendingWrites.values()];
		pendingWrites.clear();
		for (const pending of pendings) {
			if (pending.timer !== undefined) clearTimeout(pending.timer);
			if (!pending.gone) this._reportPendingWrite(pending);
		}
	}

	_scheduleAggregated() {
		if (this.aggregateTimer) clearTimeout(this.aggregateTimer);
		this.aggregateTimer = setTimeout(this._onTimeout, this.aggregateTimeout);
	}

	_onTimeout() {
		this.aggregateTimer = undefined;
		const changes = this.aggregatedChanges;
		const removals = this.aggregatedRemovals;
		this.aggregatedChanges = new Set();
		this.aggregatedRemovals = new Set();
		this.emit("aggregated", changes, removals);
	}
}

/**
 * @template A
 * @template B
 * @param {A} obj input a
 * @param {B} exports input b
 * @returns {A & B} merged
 */
const mergeExports = (obj, exports) => {
	const descriptors = Object.getOwnPropertyDescriptors(exports);
	Object.defineProperties(obj, descriptors);
	return /** @type {A & B} */ (Object.freeze(obj));
};

/** @typedef {typeof Watchpack & { util: { readonly globToRegExp: typeof globToRegExp } }} WatchpackExports */

module.exports = /** @type {WatchpackExports} */ (
	mergeExports(Watchpack, {
		util: {
			get globToRegExp() {
				return globToRegExp;
			},
		},
	})
);
