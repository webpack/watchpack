/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const { EventEmitter } = require("events");
const path = require("path");
const fs = require("graceful-fs");
const LinkResolver = require("./LinkResolver");
const { TimeInfoSnapshot } = require("./TimeInfoSnapshot");
const getWatcherManager = require("./getWatcherManager");
const globToRegExp = require("./util/globToRegExp");
const watchEventSource = require("./watchEventSource");

/** @typedef {import("./getWatcherManager").WatcherManagerInstance} WatcherManager */
/** @typedef {import("./DirectoryWatcher")} DirectoryWatcher */
/** @typedef {import("./DirectoryWatcher").DirectoryWatcherEvents} DirectoryWatcherEvents */
/** @typedef {import("./DirectoryWatcher").FileWatcherEvents} FileWatcherEvents */
/** @typedef {import("./DirectoryWatcher").ChangeKind} ChangeKind */
/** @typedef {import("./DirectoryWatcher").FileChangeKind} FileChangeKind */

// eslint-disable-next-line jsdoc/reject-any-type
/** @typedef {Record<string, (...args: any[]) => any>} EventMap */
/**
 * @template {EventMap} T
 * @typedef {{ [K in keyof T]: Parameters<T[K]> }} EventArguments
 */

/**
 * @template {EventMap} T
 * @typedef {import("./DirectoryWatcher").WatcherInstance<T>} Watcher
 */

/** @typedef {(item: string) => boolean} IgnoredFunction */
/** @typedef {(string | RegExp | IgnoredFunction)[] | RegExp | string | IgnoredFunction} Ignored */

/**
 * @typedef {object} WatcherOptions
 * @property {boolean=} followSymlinks true when need to resolve symlinks and watch symlink and real file, otherwise false
 * @property {Ignored=} ignored ignore some files from watching (glob pattern or regexp)
 * @property {number | boolean=} poll true when need to enable polling mode for watching, otherwise false
 * @property {boolean=} ignorePermissionErrors false to report errors for entries that cannot be read for lack of permission
 * @property {boolean=} persistent false when watching must not keep the process running, otherwise true
 */

/** @typedef {{ stabilityThreshold?: number, pollInterval?: number }} AwaitWriteFinishOptions */
/** @typedef {WatcherOptions & { aggregateTimeout?: number, ignoreInitial?: boolean, alwaysStat?: boolean, atomic?: boolean | number, cwd?: string, depth?: number, awaitWriteFinish?: boolean | AwaitWriteFinishOptions }} WatchOptions */

/**
 * @typedef {object} NormalizedWatchOptions
 * @property {boolean} followSymlinks true when need to resolve symlinks and watch symlink and real file, otherwise false
 * @property {IgnoredFunction} ignored ignore some files from watching (glob pattern or regexp)
 * @property {number | boolean=} poll true when need to enable polling mode for watching, otherwise false
 * @property {boolean=} ignorePermissionErrors false to report errors for entries that cannot be read for lack of permission
 * @property {boolean} persistent false when watching must not keep the process running, otherwise true
 */

/** @typedef {`scan (${string})` | "change" | "rename" | `watch ${string}` | `directory-removed ${string}`} EventType */
/** @typedef {{ safeTime: number, timestamp: number, accuracy: number }} Entry */
/** @typedef {{ safeTime: number }} OnlySafeTimeEntry */

// eslint-disable-next-line jsdoc/ts-no-empty-object-type
/** @typedef {{  }} ExistenceOnlyTimeEntry */
/** @typedef {Map<string, Entry | OnlySafeTimeEntry | ExistenceOnlyTimeEntry | null>} TimeInfoEntries */
/** @typedef {{ fileTimeInfoEntries: TimeInfoEntries, contextTimeInfoEntries: TimeInfoEntries }} LazyTimeInfoEntries */
/** @typedef {Set<string>} Changes */
/** @typedef {Set<string>} Removals */
/** @typedef {{ changes: Changes, removals: Removals }} Aggregated */
/** @typedef {{ files?: Iterable<string>, directories?: Iterable<string>, missing?: Iterable<string>, startTime?: number }} WatchMethodOptions */
/** @typedef {Record<string, number>} Times */
/** @typedef {{ startTime?: number }} WatchPathsOptions */
/** @typedef {import("fs").Stats} Stats */

/**
 * @param {string} file file
 * @param {ChangeKind} kind what happened to the file
 * @returns {Stats | undefined} the stats of the file, undefined when it was removed or cannot be stat'ed
 */
const statIfExists = (file, kind) => {
	if (kind === "unlink" || kind === "unlink-dir") return undefined;
	try {
		return fs.statSync(file);
	} catch (_err) {
		return undefined;
	}
};
/** @typedef {{ timer: NodeJS.Timeout, report: () => void }} HeldRemoval */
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

/**
 * @param {string[]} paths paths a watcher reports
 * @param {string | string[]} more paths to report too
 * @returns {string | string[]} all of them, each once
 */
const union = (paths, more) => {
	const all = new Set(paths);
	for (const item of typeof more === "string" ? [more] : more) all.add(item);
	return all.size === 1 ? [...all][0] : [...all];
};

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
 * @param {string} cwd the directory relative paths are in
 * @param {Iterable<string>} paths paths
 * @returns {string[]} the paths, relative ones resolved against `cwd`
 */
const resolveAll = (cwd, paths) =>
	// an absolute path stays as it was given, e.g. with ".." after a
	// symlink, which resolving would change
	Array.from(paths, (item) =>
		path.isAbsolute(item) ? item : path.resolve(cwd, item),
	);

/**
 * @param {string} cwd the directory paths are reported relative to
 * @param {string} item absolute path
 * @returns {string} the path relative to `cwd`; ".." segments are kept, as
 * they can follow a symlink, and such a path outside `cwd` stays absolute
 */
const relativeTo = (cwd, item) => {
	const separators = path.sep === "\\" ? /[\\/]+/ : /\/+/;
	// the root keeps its separators: a UNC root starts with two
	const { root } = path.parse(item);
	const segments = item.slice(root.length).split(separators);
	if (!segments.includes("..")) return path.relative(cwd, item);
	// drop only what cannot change where the path leads: "." and empty segments
	const kept = segments.filter((segment) => segment !== "" && segment !== ".");
	const spelled =
		(path.sep === "\\" ? root.replace(/\//g, "\\") : root) +
		kept.join(path.sep);
	const prefix = cwd.endsWith(path.sep) ? cwd : cwd + path.sep;
	// Windows names ignore case, as `path.relative` does there
	const inside =
		path.sep === "\\"
			? spelled.toLowerCase().startsWith(prefix.toLowerCase())
			: spelled.startsWith(prefix);
	return inside ? spelled.slice(prefix.length) : spelled;
};

/**
 * @param {string} cwd the directory paths are reported relative to
 * @param {Set<string>} paths absolute paths
 * @returns {Set<string>} the paths relative to `cwd`
 */
const relativeAll = (cwd, paths) => {
	/** @type {Set<string>} */
	const relative = new Set();
	for (const item of paths) relative.add(relativeTo(cwd, item));
	return relative;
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
 * @param {RegExp} regexp regexp
 * @returns {IgnoredFunction} a predicate independent of the caller's lastIndex
 */
const regexpToFunction = (regexp) => {
	if (regexp.sticky) {
		// A sticky match starts at zero for each path, not at any later match.
		const clone = new RegExp(regexp.source, regexp.flags);
		return (item) => {
			clone.lastIndex = 0;
			return clone.test(item);
		};
	}
	const matcher = regexp.global
		? new RegExp(regexp.source, regexp.flags.replace(/g/g, ""))
		: regexp;
	return (item) => matcher.test(item);
};

/**
 * @param {Ignored=} ignored ignored
 * @returns {(item: string) => boolean} ignored to function
 */
const ignoredToFunction = (ignored) => {
	if (Array.isArray(ignored)) {
		/** @type {string[]} */
		const stringRegexps = [];
		/** @type {IgnoredFunction[]} */
		const regexpTests = [];
		/** @type {IgnoredFunction[]} */
		const functions = [];
		for (const item of ignored) {
			if (typeof item === "function") {
				functions.push(item);
			} else if (item instanceof RegExp) {
				regexpTests.push(regexpToFunction(item));
			} else {
				const stringRegexp = stringToRegexp(item);
				if (stringRegexp) stringRegexps.push(stringRegexp);
			}
		}
		if (stringRegexps.length > 0) {
			regexpTests.push(regexpToFunction(new RegExp(stringRegexps.join("|"))));
		}
		if (regexpTests.length === 0) {
			if (functions.length === 0) return () => false;
			if (functions.length === 1) return functions[0];
		}
		return (item) => {
			const normalized = normalizeSeparators(item);
			return (
				regexpTests.some((test) => test(normalized)) ||
				// like a single function, these get the path as it is
				functions.some((fn) => fn(item))
			);
		};
	} else if (typeof ignored === "string") {
		const stringRegexp = stringToRegexp(ignored);
		if (!stringRegexp) {
			return () => false;
		}
		const regexp = new RegExp(stringRegexp);
		return (item) => regexp.test(normalizeSeparators(item));
	} else if (ignored instanceof RegExp) {
		const test = regexpToFunction(ignored);
		return (item) => test(normalizeSeparators(item));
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
	ignorePermissionErrors: options.ignorePermissionErrors,
	persistent: options.persistent !== false,
});

/**
 * @param {Ignored | undefined} ignored ignored
 * @returns {string | undefined} a key equal for ignored options that ignore the same, undefined for a function
 */
const ignoredKey = (ignored) => {
	if (ignored === undefined || ignored === null) return "-";
	if (typeof ignored === "string") return JSON.stringify(ignored);
	if (ignored instanceof RegExp) {
		// `test` of a global or sticky regexp depends on its `lastIndex`
		if (ignored.global || ignored.sticky) return undefined;
		return `/${ignored.source}/${ignored.flags}`;
	}
	if (!Array.isArray(ignored)) return undefined;
	const keys = [];
	for (const item of ignored) {
		if (typeof item !== "string" && !(item instanceof RegExp)) {
			return undefined;
		}
		const key = ignoredKey(item);
		// one item that cannot be compared, e.g. a global regexp
		if (key === undefined) return undefined;
		keys.push(key);
	}
	return `[${keys.join(",")}]`;
};

/**
 * @param {WatchOptions} options options
 * @returns {string | undefined} a key equal for options that watch the same, undefined when they cannot be compared
 */
const optionsKey = (options) => {
	const ignored = ignoredKey(options.ignored);
	if (ignored === undefined) return undefined;
	return `${Boolean(options.followSymlinks)}|${options.poll}|${
		options.ignorePermissionErrors
	}|${options.persistent !== false}|${ignored}`;
};

const normalizeCache = new WeakMap();
// Options equal in content share their normalized options, and with them the
// directory watchers: a tool that creates a new Watchpack instance with new
// but equal options on each rebuild, and closes the old one, would otherwise
// close and open again every watcher and scan every directory again.
/** @type {Map<string, NormalizedWatchOptions>} */
const equalOptions = new Map();
/**
 * @param {WatchOptions} options options
 * @returns {NormalizedWatchOptions} normalized options
 */
const cachedNormalizeOptions = (options) => {
	const cacheEntry = normalizeCache.get(options);
	if (cacheEntry !== undefined) return cacheEntry;
	const key = optionsKey(options);
	let normalized = key === undefined ? undefined : equalOptions.get(key);
	if (normalized === undefined) {
		normalized = normalizeOptions(options);
		if (key !== undefined) equalOptions.set(key, normalized);
	}
	normalizeCache.set(options, normalized);
	return normalized;
};

/**
 * @param {string} file a path, symlinks followed
 * @returns {boolean} true when it leads to an existing file
 */
const resolvesToFile = (file) => {
	try {
		return !fs.statSync(file).isDirectory();
	} catch (_err) {
		return false;
	}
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
 * @param {boolean=} isDirectory true when a directory appeared at the path
 */
function fileChange(mtime, type, initial, kind, isDirectory) {
	const { watchpack, files } = /** @type {WatchpackFileWatcher} */ (this.owner);
	// a directory replaced the file: its removal comes first, not a change
	for (const file of files) {
		if (isDirectory && watchpack._heldRemovals !== undefined) {
			watchpack._settleRemoval(file, file);
		}
		watchpack._onChange(file, mtime, file, type, kind);
	}
}

/**
 * @this {Watcher<FileWatcherEvents>}
 * @param {EventType} type event type
 * @param {boolean=} isFile true when a file was removed, false for a directory
 */
function fileRemove(type, isFile) {
	const { watchpack, files } = /** @type {WatchpackFileWatcher} */ (this.owner);
	for (const file of files) {
		watchpack._onRemove(file, file, type, isFile);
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
		// most files are watched under one path: kept without an array, as
		// there is a file watcher for each watched file
		/** @type {string | string[]} */
		this.paths = files;
		this.watcher = watcher;
		watcher.owner = this;
		watcher.on("initial-missing", fileInitialMissing);
		watcher.on("change", fileChange);
		watcher.on("remove", fileRemove);
	}

	/**
	 * @returns {string[]} the paths the watcher reports, symlinks to the file included
	 */
	get files() {
		const { paths } = this;
		return typeof paths === "string" ? [paths] : paths;
	}

	/**
	 * @param {string | string[]} files the paths the watcher reports
	 */
	set files(files) {
		this.paths = files;
	}

	/**
	 * @param {string | string[]} files files
	 */
	update(files) {
		this.paths = files;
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
 * @param {string} directory a watched directory
 * @param {string} file a path in it
 * @param {number} depth how many levels of subdirectories are reported
 * @returns {boolean} true when the path is in a subdirectory deeper than that
 */
const isDeeper = (directory, file, depth) => {
	const relative = path.relative(directory, file);
	let separators = 0;
	for (let i = relative.indexOf(path.sep); i !== -1;) {
		if (++separators > depth) return true;
		i = relative.indexOf(path.sep, i + 1);
	}
	return false;
};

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
	const { _depth: depth } = watchpack;
	if (depth !== undefined) {
		if (isDeeper(this.path, file, depth)) return;
		// a catch-up on attach reports changes anywhere below as the
		// directory itself: only report it when one was shallow enough
		if (
			type === "watch (outdated on attach)" &&
			file === this.path &&
			this.directoryWatcher.getSafeTime(new Set(), depth) <
				/** @type {number} */ (this.startTime)
		) {
			return;
		}
	}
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
	 * @param {string | string[]} directories directories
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
 * @property {(file: string, mtime: number, type: EventType, kind: ChangeKind, stats?: Stats) => void} change change event, `kind` tells what happened, `stats` are passed with `alwaysStat`
 * @property {(file: string, type: EventType) => void} remove remove event
 * @property {(changes: Changes, removals: Removals) => void} aggregated aggregated event
 * @property {() => void} ready ready event, once the initial scans of a `watch()` call are done
 * @property {(err: unknown) => void} error error event, for watcher and scan errors, which are logged when no listener is attached
 */

/**
 * @extends {EventEmitter<EventArguments<WatchpackEvents>>}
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
		/** @type {number | undefined} */
		this.startTime = undefined;
		this.paused = false;
		/** @type {Changes} */
		this.aggregatedChanges = new Set();
		/** @type {Removals} */
		this.aggregatedRemovals = new Set();
		/** @type {import("./TimeInfoSnapshot").TimeInfoSnapshot | undefined} */
		this._timeInfoSnapshot = undefined;
		/** @type {undefined | NodeJS.Timeout} */
		this.aggregateTimer = undefined;
		this._onTimeout = this._onTimeout.bind(this);
		// how long a removed file may take to come back and be reported as
		// changed instead, 0 when off
		this._atomicDelay =
			options.atomic === true
				? 100
				: typeof options.atomic === "number" && options.atomic > 0
					? options.atomic
					: 0;
		/** @type {Map<string, Map<string, HeldRemoval>> | undefined} held removals by watched item and file */
		this._heldRemovals = undefined;
		// paths passed to watch() are relative to it, reported paths too
		/** @type {string | undefined} */
		this._cwd =
			typeof options.cwd === "string" ? path.resolve(options.cwd) : undefined;
		// how many levels of subdirectories of a watched directory are reported
		/** @type {number | undefined} */
		this._depth =
			typeof options.depth === "number" && options.depth >= 0
				? Math.floor(options.depth)
				: undefined;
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
		// errors emitted already, see `_onError`
		/** @type {WeakSet<Error> | undefined} */
		this._emittedErrors = undefined;
		// counts `watch()` calls: only the latest one emits "ready"
		this._watchId = 0;
		// the catch-ups `add()` queued for a path, one for each watcher
		// reporting it, see `_catchUp`
		/** @type {Map<string, Map<WatchpackFileWatcher | WatchpackDirectoryWatcher, { startTime: number }>>} */
		this._catchUps = new Map();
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
		this._releaseTimeInfoSnapshot();
		const { files, directories, missing, startTime } = this._parseWatchArgs(
			arg1,
			arg2,
			arg3,
		);
		this.paused = false;
		// first: closing the watchers of the previous call can complete its
		// readiness check, which must not count as ready for this call
		this._watchId++;
		const { fileWatchers, directoryWatchers } = this;
		const { fileWatchersNeeded, directoryWatchersNeeded, missingFiles } =
			this._neededWatchers(files, directories, missing);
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
		this._createWatchers(
			fileWatchersNeeded,
			directoryWatchersNeeded,
			startTime,
			unneeded,
		);
		this._dropUnwatchedRemovals();
		this._dropUnwatchedWrites();
		// a path watched still keeps its catch-up, since the start time of
		// this call; one not watched any more loses it, also when added again
		if (startTime === undefined) {
			this._catchUps.clear();
		} else if (this._catchUps.size > 0) {
			/** @type {Set<string>} */
			const watched = new Set();
			for (const w of fileWatchers.values()) {
				for (const item of w.files) watched.add(item);
			}
			for (const w of directoryWatchers.values()) {
				for (const item of w.directories) watched.add(item);
			}
			for (const [item, tokens] of this._catchUps) {
				if (watched.has(item)) {
					for (const token of tokens.values()) token.startTime = startTime;
				} else {
					this._catchUps.delete(item);
				}
			}
		}
		this._missing = missingFiles;
		this.startTime = startTime;
		this._waitForReady();
	}

	/**
	 * @overload
	 * @param {string | Iterable<string>} arg1 paths, each watched as the file, directory or missing path it is
	 * @param {WatchPathsOptions=} arg2 options
	 * @returns {this}
	 */
	/**
	 * @overload
	 * @param {WatchMethodOptions} arg1 files, directories and missing paths to watch too
	 * @returns {this}
	 */
	/**
	 * Watches more paths, and keeps watching the others. A path watched
	 * already stays as it is. Changes are reported since the start time of
	 * the last `watch()` call, unless another one is given.
	 * @param {string | Iterable<string> | WatchMethodOptions} arg1 paths, or files, directories and missing paths
	 * @param {WatchPathsOptions=} arg2 options
	 * @returns {this} this
	 */
	add(arg1, arg2) {
		const parsed = this._parseWatchArgs(arg1, arg2, undefined, true);
		// read twice, to plan the watchers and to sort files from missing paths
		const files = [...parsed.files];
		const { directories, missing } = parsed;
		const startTime =
			parsed.startTime === undefined ? this.startTime : parsed.startTime;
		this._watchId++;
		const { fileWatchers, directoryWatchers } = this;
		const { fileWatchersNeeded, directoryWatchersNeeded, missingFiles } =
			this._neededWatchers(files, directories, missing);
		for (const [key, needed] of fileWatchersNeeded) {
			const w = fileWatchers.get(key);
			if (w === undefined) continue;
			const before = w.files;
			w.update(union(before, needed));
			this._catchUp(w, before, startTime);
			fileWatchersNeeded.delete(key);
		}
		for (const [key, needed] of directoryWatchersNeeded) {
			const w = directoryWatchers.get(key);
			if (w === undefined) continue;
			const before = w.directories;
			w.update(union(before, needed));
			this._catchUp(w, before, startTime);
			directoryWatchersNeeded.delete(key);
		}
		// New watchers are not in the previous snapshot's reverse index.
		if (
			this._timeInfoSnapshot !== undefined &&
			(fileWatchersNeeded.size > 0 || directoryWatchersNeeded.size > 0)
		) {
			this._timeInfoSnapshot.markChanged();
		}
		this._createWatchers(
			fileWatchersNeeded,
			directoryWatchersNeeded,
			startTime,
			[],
		);
		// a path is watched as a file or as a missing path, as it was given last
		for (const file of files) this._missing.delete(file);
		for (const file of missingFiles) this._missing.add(file);
		if (this.startTime === undefined) this.startTime = startTime;
		this._waitForReady();
		return this;
	}

	/**
	 * A watcher that is kept reports the paths added to it from now on. The
	 * change since the start time that a new watcher would report on attach
	 * is reported for them, and not again for the paths it reported before.
	 * @param {WatchpackFileWatcher | WatchpackDirectoryWatcher} w watcher
	 * @param {string[]} before paths it reported before
	 * @param {number | undefined} startTime start time
	 */
	_catchUp(w, before, startTime) {
		if (startTime === undefined) return;
		const isFile = w instanceof WatchpackFileWatcher;
		const added = (isFile ? w.files : w.directories).filter(
			(item) => !before.includes(item),
		);
		if (added.length === 0) return;
		const { watcher } = w;
		const token = { startTime };
		for (const item of added) {
			let tokens = this._catchUps.get(item);
			if (tokens === undefined) {
				tokens = new Map();
				this._catchUps.set(item, tokens);
			}
			tokens.set(w, token);
		}
		process.nextTick(() => {
			/**
			 * @param {string} item an added path
			 * @returns {boolean} true while its catch-up is still wanted
			 */
			const wanted = (item) => {
				if (watcher.closed) return false;
				const tokens = this._catchUps.get(item);
				return (
					tokens !== undefined &&
					tokens.get(w) === token &&
					(isFile ? w.files : w.directories).includes(item)
				);
			};
			// what to report is known only now, and again whenever a `watch()`,
			// also one from a listener, changes the start time
			let usedStartTime = token.startTime;
			let events = added.some(wanted)
				? this._catchUpEvents(watcher, usedStartTime)
				: [];
			/** @type {Set<string>} */
			const reported = new Set();
			for (let i = 0; i < events.length; i++) {
				const [item, mtime, type, kind] = events[i];
				const key = `${item}\0${kind}`;
				if (reported.has(key)) continue;
				reported.add(key);
				for (const path of added) {
					// checked right before each report: a listener may remove a path
					if (!wanted(path)) continue;
					// the watcher's own listener, as if it reported only this path
					const owner = { watchpack: this, files: [path], directories: [path] };
					if (isFile) {
						fileChange.call(
							/** @type {Watcher<FileWatcherEvents>} */ (
								/** @type {unknown} */ ({ owner })
							),
							mtime,
							type,
							true,
							/** @type {FileChangeKind} */ (kind),
						);
					} else {
						directoryChange.call(
							/** @type {Watcher<DirectoryWatcherEvents>} */ (
								/** @type {unknown} */ ({
									owner,
									path: watcher.path,
									directoryWatcher: watcher.directoryWatcher,
									startTime: token.startTime,
								})
							),
							/** @type {string} */ (item),
							mtime,
							type,
							true,
							kind,
						);
					}
				}
				if (token.startTime !== usedStartTime) {
					usedStartTime = token.startTime;
					events = this._catchUpEvents(watcher, usedStartTime);
					i = -1;
				}
			}
			for (const path of added) {
				const tokens = this._catchUps.get(path);
				if (tokens === undefined || tokens.get(w) !== token) continue;
				tokens.delete(w);
				if (tokens.size === 0) this._catchUps.delete(path);
			}
		});
	}

	/**
	 * What a new watcher with the start time would get reported on attach.
	 * @param {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} watcher watcher
	 * @param {number} startTime start time
	 * @returns {[string | undefined, number, EventType, ChangeKind][]} file, time, type and kind of each change
	 */
	_catchUpEvents(watcher, startTime) {
		const { directoryWatcher, path: target } = watcher;
		const isDirectory = target === directoryWatcher.path;
		if (startTime === 0) {
			// with start time 0 everything known is new
			/** @type {[string | undefined, number, EventType, ChangeKind][]} */
			const events = directoryWatcher
				.collectKnown(target)
				.map(([item, mtime, kind]) => [
					item,
					mtime,
					"watch (initial on attach)",
					kind,
				]);
			if (isDirectory && directoryWatcher._listed && directoryWatcher.exists) {
				events.unshift([
					target,
					Date.now(),
					"watch (initial on attach)",
					"add-dir",
				]);
			}
			return events;
		}
		const safeTime = isDirectory
			? directoryWatcher.getSafeTime(new Set(), this._depth)
			: (directoryWatcher.files.get(target) || { safeTime: 0 }).safeTime;
		if (!safeTime || safeTime < startTime) return [];
		return [[target, safeTime, "watch (outdated on attach)", "change"]];
	}

	/**
	 * @overload
	 * @param {string | Iterable<string>} arg1 paths to stop watching
	 * @returns {this}
	 */
	/**
	 * @overload
	 * @param {WatchMethodOptions} arg1 files, directories and missing paths to stop watching
	 * @returns {this}
	 */
	/**
	 * Stops watching some paths, whatever they were watched as, and keeps
	 * watching the others. A path that is not watched is left alone.
	 * @param {string | Iterable<string> | WatchMethodOptions} arg1 paths, or files, directories and missing paths
	 * @returns {this} this
	 */
	remove(arg1) {
		/** @type {Set<string>} */
		const removed = new Set();
		const cwd = this._cwd;
		/**
		 * @param {Iterable<string> | undefined} paths paths
		 */
		const collect = (paths) => {
			if (paths === undefined) return;
			for (const item of cwd === undefined ? paths : resolveAll(cwd, paths)) {
				removed.add(item);
			}
		};
		if (typeof arg1 === "string") {
			collect([arg1]);
		} else if (isIterable(arg1)) {
			collect(/** @type {Iterable<string>} */ (arg1));
		} else {
			const { files, directories, missing } =
				/** @type {WatchMethodOptions} */ (arg1);
			collect(files);
			collect(directories);
			collect(missing);
		}
		if (removed.size === 0) return this;
		/** @type {(WatchpackFileWatcher | WatchpackDirectoryWatcher)[]} */
		const unneeded = [];
		/**
		 * @param {string[]} paths paths a watcher reports
		 * @returns {string[] | undefined} the ones that stay, undefined when they all do
		 */
		const remaining = (paths) => {
			if (paths.every((item) => !removed.has(item))) return undefined;
			return paths.filter((item) => !removed.has(item));
		};
		for (const [key, w] of this.fileWatchers) {
			const kept = remaining(w.files);
			if (kept === undefined) continue;
			if (kept.length === 0) {
				unneeded.push(w);
				this.fileWatchers.delete(key);
			} else {
				w.update(kept.length === 1 ? kept[0] : kept);
			}
		}
		for (const [key, w] of this.directoryWatchers) {
			const kept = remaining(w.directories);
			if (kept === undefined) continue;
			if (kept.length === 0) {
				unneeded.push(w);
				this.directoryWatchers.delete(key);
			} else {
				w.update(kept);
			}
		}
		for (const item of removed) {
			this._missing.delete(item);
			this._catchUps.delete(item);
		}
		for (const w of unneeded) w.close();
		this._dropUnwatchedRemovals();
		this._dropUnwatchedWrites();
		// the scans of the paths that are left may be done now
		this._waitForReady();
		return this;
	}

	/**
	 * The paths watched now, as `watch()` takes them: `watch(getWatched())`
	 * changes nothing. Ignored paths are not watched. With the `cwd` option,
	 * paths are relative to it, as reported paths are.
	 * @returns {{ files: string[], directories: string[], missing: string[] }} the watched paths
	 */
	getWatched() {
		/** @type {Set<string>} */
		const directories = new Set();
		// the keys of the directory watchers that report a path
		/** @type {Map<string, Set<string>>} */
		const directoryKeys = new Map();
		for (const [key, w] of this.directoryWatchers) {
			for (const directory of w.directories) {
				directories.add(directory);
				const keys = directoryKeys.get(directory);
				if (keys === undefined) {
					directoryKeys.set(directory, new Set([key]));
				} else {
					keys.add(key);
				}
			}
		}
		/** @type {Set<string>} */
		const files = new Set();
		/** @type {Set<string>} */
		const missing = new Set();
		for (const [key, w] of this.fileWatchers) {
			for (const file of w.files) {
				// a followed symlink of a directory is watched as a file too, under
				// another key than the directory; a path given as a file and as a
				// directory has a file watcher under the key of the directory
				const keys = directoryKeys.get(file);
				if (keys !== undefined && !keys.has(key)) continue;
				(this._missing.has(file) ? missing : files).add(file);
			}
		}
		const cwd = this._cwd;
		/**
		 * @param {Set<string>} paths paths
		 * @returns {string[]} the paths as reported
		 */
		const report = (paths) =>
			cwd === undefined
				? [...paths]
				: Array.from(paths, (item) => relativeTo(cwd, item));
		return {
			files: report(files),
			directories: report(directories),
			missing: report(missing),
		};
	}

	/**
	 * @param {string | Iterable<string> | WatchMethodOptions} arg1 paths, files or watch options
	 * @param {Iterable<string> | WatchPathsOptions=} arg2 directories or options
	 * @param {number=} arg3 startTime
	 * @param {boolean=} noDefaultStartTime true to leave a missing start time undefined
	 * @returns {{ files: Iterable<string>, directories: Iterable<string>, missing: Iterable<string>, startTime: number | undefined }} what to watch, paths resolved
	 */
	_parseWatchArgs(arg1, arg2, arg3, noDefaultStartTime = false) {
		/** @type {Iterable<string>} */
		let files;
		/** @type {Iterable<string>} */
		let directories;
		/** @type {Iterable<string>} */
		let missing;
		/** @type {number | undefined} */
		let startTime;
		const cwd = this._cwd;
		if (typeof arg1 === "string" || (isIterable(arg1) && !isIterable(arg2))) {
			({ files, directories, missing } = sortPaths(
				cwd === undefined
					? /** @type {string | Iterable<string>} */ (arg1)
					: resolveAll(
							cwd,
							typeof arg1 === "string"
								? [arg1]
								: /** @type {Iterable<string>} */ (arg1),
						),
			));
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
		// what exists already is reported as added, as chokidar does by default
		if (
			!noDefaultStartTime &&
			startTime === undefined &&
			this.options.ignoreInitial === false
		) {
			startTime = 0;
		}
		if (cwd !== undefined) {
			files = resolveAll(cwd, files);
			directories = resolveAll(cwd, directories);
			missing = resolveAll(cwd, missing);
		}
		return { files, directories, missing, startTime };
	}

	/**
	 * @param {Iterable<string>} files files
	 * @param {Iterable<string>} directories directories
	 * @param {Iterable<string>} missing missing paths
	 * @returns {{ fileWatchersNeeded: Map<string, string | string[]>, directoryWatchersNeeded: Map<string, string | string[]>, missingFiles: Set<string> }} the watchers the paths need, by the path they watch, with the paths they report
	 */
	_neededWatchers(files, directories, missing) {
		const { ignored } = this.watcherOptions;
		/**
		 * @param {string} path path
		 * @returns {boolean} true when need to filter, otherwise false
		 */
		const filter = (path) => !ignored(path);
		/** @type {Map<string, string | string[]>} */
		const fileWatchersNeeded = new Map();
		/** @type {Map<string, string | string[]>} */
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
		return { fileWatchersNeeded, directoryWatchersNeeded, missingFiles };
	}

	/**
	 * @param {Map<string, string | string[]>} fileWatchersNeeded file watchers to create
	 * @param {Map<string, string | string[]>} directoryWatchersNeeded directory watchers to create
	 * @param {number | undefined} startTime start time
	 * @param {(WatchpackFileWatcher | WatchpackDirectoryWatcher)[]} unneeded watchers to close, once the new ones exist
	 */
	_createWatchers(
		fileWatchersNeeded,
		directoryWatchersNeeded,
		startTime,
		unneeded,
	) {
		const { fileWatchers, directoryWatchers } = this;
		// Create new watchers and install handlers on these watchers
		watchEventSource.batch(() => {
			for (const [key, files] of fileWatchersNeeded) {
				const watcher = this.watcherManager.watchFile(key, startTime);
				if (watcher) {
					fileWatchers.set(key, new WatchpackFileWatcher(this, watcher, files));
				}
			}
			for (const [key, directories] of directoryWatchersNeeded) {
				const watcher = this.watcherManager.watchDirectory(
					key,
					startTime,
					this._depth,
				);
				if (watcher) {
					directoryWatchers.set(
						key,
						new WatchpackDirectoryWatcher(this, watcher, directories),
					);
				}
			}
			for (const w of unneeded) w.close();
		});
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
		this._releaseTimeInfoSnapshot();
		this.paused = true;
		if (this.aggregateTimer) {
			clearTimeout(this.aggregateTimer);
			this.aggregateTimer = undefined;
		}
		this._flushHeldRemovals();
		this._flushPendingWrites();
		this._catchUps.clear();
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
		this._flushHeldRemovals();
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
	 * @overload
	 * @param {{ lazy?: false }=} options options
	 * @returns {TimeInfoEntries} time info entries of files and directories
	 */
	/**
	 * Gives what `collectTimeInfoEntries` collects, but reads an entry only when
	 * it is asked for. The maps are valid until the next `watch` or `close`; a
	 * call without a change since the last one gives the same maps.
	 * @overload
	 * @param {{ lazy: true }} options read an entry only when it is asked for
	 * @returns {LazyTimeInfoEntries} file and directory time info entries
	 */
	/**
	 * @param {{ lazy?: boolean }=} options options
	 * @returns {TimeInfoEntries | LazyTimeInfoEntries} time info entries
	 */
	getTimeInfoEntries(options) {
		if (options !== undefined && options.lazy) {
			let snapshot = this._timeInfoSnapshot;
			if (snapshot === undefined || snapshot.changed) {
				snapshot = new TimeInfoSnapshot(this._getAllDirectoryWatchers());
				this._timeInfoSnapshot = snapshot;
			}
			return {
				fileTimeInfoEntries: snapshot.fileTimeInfoEntries,
				contextTimeInfoEntries: snapshot.contextTimeInfoEntries,
			};
		}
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
		for (const w of this._getAllDirectoryWatchers()) {
			w.collectTimeInfoEntries(fileTimestamps, directoryTimestamps);
		}
	}

	/**
	 * @returns {DirectoryWatcher[]} the directory watchers of this instance, in order
	 */
	_getAllDirectoryWatchers() {
		/** @type {Set<DirectoryWatcher>} */
		const allWatchers = new Set();
		addWatchersToSet(this.fileWatchers.values(), allWatchers);
		addWatchersToSet(this.directoryWatchers.values(), allWatchers);
		return [...allWatchers];
	}

	/**
	 * Fills the lazy maps of `getTimeInfoEntries` and ends them, so they keep the entries
	 * of their time once the watchers they read from change or close.
	 */
	_releaseTimeInfoSnapshot() {
		if (this._timeInfoSnapshot === undefined) return;
		this._timeInfoSnapshot.fill();
		this._timeInfoSnapshot.release();
		this._timeInfoSnapshot = undefined;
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
		const cwd = this._cwd;
		if (cwd !== undefined) {
			return {
				changes: relativeAll(cwd, changes),
				removals: relativeAll(cwd, removals),
			};
		}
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
			// a permission error is passed again to a watcher that attaches
			// later, which may be one more of this instance: emit it once
			if (err instanceof Error) {
				if (this._emittedErrors === undefined) {
					this._emittedErrors = new WeakSet();
				} else if (this._emittedErrors.has(err)) {
					return true;
				}
				this._emittedErrors.add(err);
			}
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
		if (this._heldRemovals !== undefined) {
			if (kind === "add") {
				// removed and back again: an editor's atomic write
				if (this._releaseRemoval(item, file)) kind = "change";
			} else if (kind === "add-dir") {
				// a directory replaced the file: its removal comes first
				this._settleRemoval(item, file);
			} else if (kind === "change" && this._isRemovalHeld(item, file)) {
				// a followed symlink was pointed elsewhere: back only when it
				// leads to a file again, else its removal comes first
				if (resolvesToFile(file)) {
					this._releaseRemoval(item, file);
				} else {
					this._settleRemoval(item, file);
				}
			}
		}
		if (this._awaitWriteFinish !== undefined && !this.paused) {
			const key = `${item}\0${file}`;
			if (this._pendingWrites === undefined) this._pendingWrites = new Map();
			const pending = this._pendingWrites.get(key);
			// A dangling link's target disappeared; there is no write to settle.
			if (
				(kind === "add" || kind === "change") &&
				type !== "watch (symlink target missing)"
			) {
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
		if (
			kind === "unlink" &&
			this._holdRemoval(item, file, () =>
				this._reportChange(item, mtime, file, type, kind),
			)
		) {
			return;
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
			if (this.options.alwaysStat) {
				this.emit(
					"change",
					this._relative(file),
					mtime,
					type,
					kind,
					statIfExists(file, kind),
				);
			} else {
				this.emit("change", this._relative(file), mtime, type, kind);
			}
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
	 * @param {boolean=} isFile true when a watched file was removed
	 */
	_onRemove(item, file, type, isFile) {
		file = file || item;
		// what was being written in it is gone with it
		if (this._pendingWrites !== undefined) this._dropPendingWritesOf(item);
		if (
			isFile &&
			this._holdRemoval(item, file, () => this._reportRemove(item, file, type))
		) {
			return;
		}
		this._reportRemove(item, file, type);
	}

	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @param {EventType} type type
	 */
	_reportRemove(item, file, type) {
		// what was removed inside it comes first, as without holding
		if (this._heldRemovals !== undefined) this._settleRemovalsOf(item);
		if (!this.paused) {
			this.emit("remove", this._relative(file), type);
			// a listener may have closed or paused this watcher
			if (!this.paused) this._scheduleAggregated();
		}
		this.aggregatedChanges.delete(item);
		this.aggregatedRemovals.add(item);
	}

	/**
	 * With the `atomic` option, holds back the removal of a file for a moment:
	 * when the file comes back meanwhile, one change is reported instead.
	 * @param {string} item item
	 * @param {string} file file
	 * @param {() => void} report reports the removal
	 * @returns {boolean} true when the removal is held back
	 */
	_holdRemoval(item, file, report) {
		if (this._atomicDelay === 0 || this.paused) return false;
		if (this._heldRemovals === undefined) this._heldRemovals = new Map();
		let held = this._heldRemovals.get(item);
		if (held === undefined) {
			held = new Map();
			this._heldRemovals.set(item, held);
		}
		const heldOfItem = held;
		const old = heldOfItem.get(file);
		if (old) clearTimeout(old.timer);
		const timer = setTimeout(() => {
			this._takeRemoval(item, file);
			report();
		}, this._atomicDelay);
		if (!this.watcherOptions.persistent) timer.unref();
		heldOfItem.set(file, { timer, report });
		return true;
	}

	/**
	 * Takes a held removal out, stopping its timer.
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {HeldRemoval | undefined} the held removal, if any
	 */
	_takeRemoval(item, file) {
		const heldRemovals = /** @type {Map<string, Map<string, HeldRemoval>>} */ (
			this._heldRemovals
		);
		const heldOfItem = heldRemovals.get(item);
		if (heldOfItem === undefined) return;
		const held = heldOfItem.get(file);
		if (held === undefined) return;
		clearTimeout(held.timer);
		heldOfItem.delete(file);
		if (heldOfItem.size === 0) heldRemovals.delete(item);
		return held;
	}

	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {boolean} true when a removal of the file is held back
	 */
	_isRemovalHeld(item, file) {
		const heldOfItem = /** @type {Map<string, Map<string, HeldRemoval>>} */ (
			this._heldRemovals
		).get(item);
		return heldOfItem !== undefined && heldOfItem.has(file);
	}

	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {boolean} true when a removal of the file was held back
	 */
	_releaseRemoval(item, file) {
		return this._takeRemoval(item, file) !== undefined;
	}

	/**
	 * Reports a held removal now.
	 * @param {string} item item
	 * @param {string} file file
	 */
	_settleRemoval(item, file) {
		const held = this._takeRemoval(item, file);
		if (held !== undefined) held.report();
	}

	/**
	 * Reports now the held removals of a watched item.
	 * @param {string} item item
	 */
	_settleRemovalsOf(item) {
		const heldRemovals = /** @type {Map<string, Map<string, HeldRemoval>>} */ (
			this._heldRemovals
		);
		const heldOfItem = heldRemovals.get(item);
		if (heldOfItem === undefined) return;
		heldRemovals.delete(item);
		for (const { timer, report } of heldOfItem.values()) {
			clearTimeout(timer);
			report();
		}
	}

	/**
	 * Drops the held removals of items that are not watched anymore.
	 */
	_dropUnwatchedRemovals() {
		const heldRemovals = this._heldRemovals;
		if (heldRemovals === undefined || heldRemovals.size === 0) return;
		/** @type {Set<string>} */
		const items = new Set();
		for (const w of this.fileWatchers.values()) {
			for (const file of w.files) items.add(file);
		}
		for (const w of this.directoryWatchers.values()) {
			for (const directory of w.directories) items.add(directory);
		}
		for (const [item, heldOfItem] of heldRemovals) {
			if (items.has(item)) continue;
			for (const { timer } of heldOfItem.values()) clearTimeout(timer);
			heldRemovals.delete(item);
		}
	}

	/**
	 * Records the held removals at once, so a paused or closed watcher still
	 * knows them.
	 */
	_flushHeldRemovals() {
		const heldRemovals = this._heldRemovals;
		if (heldRemovals === undefined) return;
		const held = [];
		for (const heldOfItem of heldRemovals.values()) {
			// one at a time: spreading a large batch exceeds the argument limit
			for (const removal of heldOfItem.values()) held.push(removal);
		}
		heldRemovals.clear();
		for (const { timer, report } of held) {
			clearTimeout(timer);
			report();
		}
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
		const { stabilityThreshold } =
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
					this._checkPendingWriteLater(pending, check);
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
					this._checkPendingWriteLater(pending, check);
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
				this._checkPendingWriteLater(pending, check);
			});
		};
		pendingWrites.set(key, pending);
		check();
	}

	/**
	 * @param {PendingWrite} pending a held back change
	 * @param {() => void} check checks whether it is still being written
	 */
	_checkPendingWriteLater(pending, check) {
		pending.timer = setTimeout(
			check,
			/** @type {{ pollInterval: number }} */ (this._awaitWriteFinish)
				.pollInterval,
		);
		if (!this.watcherOptions.persistent) pending.timer.unref();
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
		if (!this.watcherOptions.persistent) this.aggregateTimer.unref();
	}

	_onTimeout() {
		this.aggregateTimer = undefined;
		const changes = this.aggregatedChanges;
		const removals = this.aggregatedRemovals;
		this.aggregatedChanges = new Set();
		this.aggregatedRemovals = new Set();
		const cwd = this._cwd;
		if (cwd !== undefined) {
			this.emit(
				"aggregated",
				relativeAll(cwd, changes),
				relativeAll(cwd, removals),
			);
			return;
		}
		this.emit("aggregated", changes, removals);
	}

	/**
	 * @param {string} file absolute path
	 * @returns {string} the path to report: relative to `cwd` when it is set
	 */
	_relative(file) {
		return this._cwd === undefined ? file : relativeTo(this._cwd, file);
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
