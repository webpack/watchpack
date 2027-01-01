/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const { EventEmitter } = require("events");
const path = require("path");
const { performance } = require("perf_hooks");
const fs = require("graceful-fs");

const { beforeTimeInfoChange } = require("./TimeInfoSnapshot");
const watchEventSource = require("./watchEventSource");

/** @typedef {import("./index").IgnoredFunction} IgnoredFunction */
/** @typedef {import("./index").EventType} EventType */
/** @typedef {import("./index").TimeInfoEntries} TimeInfoEntries */
/** @typedef {import("./index").Entry} Entry */
/** @typedef {import("./index").ExistenceOnlyTimeEntry} ExistenceOnlyTimeEntry */
/** @typedef {import("./index").OnlySafeTimeEntry} OnlySafeTimeEntry */
/** @typedef {import("./TimeInfoSnapshot").TimeInfoEntry} TimeInfoEntry */
/** @typedef {import("./TimeInfoSnapshot").TimeInfoEntryState} TimeInfoEntryState */
/** @typedef {import("./index").EventMap} EventMap */
/**
 * @template {EventMap} T
 * @typedef {import("./index").EventArguments<T>} EventArguments
 */
/** @typedef {import("./getWatcherManager").WatcherManagerInstance} WatcherManager */
/** @typedef {import("./watchEventSource").Watcher} EventSourceWatcher */

/** @type {ExistenceOnlyTimeEntry} */
const EXISTANCE_ONLY_TIME_ENTRY = Object.freeze({});

let FS_ACCURACY = 2000;

// the OS has no watcher left for the directory, which is still there
const WATCHER_LIMIT_ERRORS = new Set(["ENOSPC", "EMFILE"]);
// the polling interval of `poll: true`
const WATCHER_LIMIT_POLL_INTERVAL = 5007;
let watcherLimitReported = false;

// numbers the watchers in order of creation, so a loop over watchers can
// leave out those added while it runs, without copying them first
let watcherSeq = 0;

const IS_OSX = require("os").platform() === "darwin";
const IS_WIN = require("os").platform() === "win32";

const { WATCHPACK_POLLING, WATCHPACK_RETRIES } = process.env;
const FORCE_POLLING =
	// @ts-expect-error avoid additional checks
	`${+WATCHPACK_POLLING}` === WATCHPACK_POLLING
		? +WATCHPACK_POLLING
		: Boolean(WATCHPACK_POLLING) && WATCHPACK_POLLING !== "false";

// Number of retries (and delay between retries, in ms) when an fs operation
// returns EBUSY. EBUSY is transient on Windows when an AV scanner, indexer,
// or another process briefly locks a file; retrying avoids incorrectly
// reporting the file as removed (see webpack/watchpack#223, #44).
//
// Configurable via `WATCHPACK_RETRIES` env var: an integer >= 0, or "false"
// to disable retries entirely. Unset / invalid values fall back to 3.
const BUSY_RETRIES = (() => {
	if (WATCHPACK_RETRIES === undefined) return 3;
	if (WATCHPACK_RETRIES === "false") return 0;
	const n = Number(WATCHPACK_RETRIES);
	return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 3;
})();
const BUSY_RETRY_DELAY = 100;

// A path that is not yet a directory (a file, or a dangling symlink) emits
// nothing when it becomes one, so watching it is retried on this interval.
const NOT_A_DIRECTORY_RETRY_DELAY = 1000;

// How many removals a directory remembers for watchers that attach later
const MAX_REMOVED_TIMES = 1000;

/**
 * @param {string} target a path
 * @returns {"directory" | "missing" | "other"} "other" when the path exists but is not, or does not resolve to, a directory
 */
const getPathKind = (target) => {
	try {
		return fs.statSync(target).isDirectory() ? "directory" : "other";
	} catch (_err) {
		try {
			fs.lstatSync(target);
			return "other";
		} catch (_err2) {
			return "missing";
		}
	}
};

/**
 * @param {string} str string
 * @returns {string} lower cased string
 */
function withoutCase(str) {
	return str.toLowerCase();
}

// Most directory watchers never use some of their maps (no subdirectories,
// symlinks, removals or watch events), so they share this empty one until
// the first entry and allocate their own then: it is never written to.
/** @type {Map<unknown, unknown>} */
const EMPTY_MAP = new Map();

/**
 * @template K, V
 * @returns {Map<K, V>} the shared empty map
 */
const emptyMap = () => /** @type {Map<K, V>} */ (EMPTY_MAP);

/**
 * @template K, V
 * @param {Map<K, V>} map a map of a directory watcher
 * @returns {boolean} true when it is the shared empty map
 */
const isShared = (map) => map === emptyMap();

/**
 * @param {string} rel a relative path
 * @returns {boolean} true when it leads out of its base, not for a name like `..app`
 */
const isOutside = (rel) => rel === ".." || rel.startsWith(`..${path.sep}`);

/**
 * Only where the file system ignores case are paths in other case the same.
 * @param {string} a a path
 * @param {string} b a path
 * @returns {boolean} true when both name the same path
 */
const isSamePath = (a, b) =>
	a === b || ((IS_OSX || IS_WIN) && withoutCase(a) === withoutCase(b));

/**
 * @param {string} parent a path
 * @param {string} child a path
 * @returns {boolean} true when child is parent or inside it
 */
const isSameOrInside = (parent, child) => {
	if (isSamePath(parent, child)) return true;
	const rel = path.relative(parent, child);
	return rel !== "" && !isOutside(rel) && !path.isAbsolute(rel);
};

/**
 * @param {number} times times
 * @param {() => void} callback callback
 * @returns {() => void} result
 */
function needCalls(times, callback) {
	return function needCallsCallback() {
		if (--times === 0) {
			return callback();
		}
	};
}

/**
 * Lowers the accuracy of an entry to the one learned since, as a new entry:
 * maps of time info entries given out before keep the entry of their time.
 * @param {Map<string, Entry>} files the entries of a directory
 * @param {string} file the path of the entry
 * @param {Entry} entry the entry
 * @returns {Entry} the entry to use
 */
function fixupEntryAccuracy(files, file, entry) {
	if (entry.accuracy <= FS_ACCURACY) return entry;
	const fixed = {
		...entry,
		safeTime: entry.safeTime - entry.accuracy + FS_ACCURACY,
		accuracy: FS_ACCURACY,
	};
	files.set(file, fixed);
	return fixed;
}

/**
 * Lowers the assumed fs accuracy to what an mtime shows. It needs `mtimeMs`:
 * a `Date` drops what is below a millisecond, so on a whole second it shows
 * the coarsest accuracy, also on file systems with 100ns timestamps (#295).
 * @param {import("fs").Stats} stats stats of a file or directory
 */
function ensureFsAccuracy(stats) {
	const mtime = stats.mtimeMs;
	if (!mtime) return;
	let accuracy = FS_ACCURACY;
	if (accuracy > 1 && mtime % 1 !== 0) accuracy = 1;
	else if (accuracy > 10 && mtime % 10 !== 0) accuracy = 10;
	else if (accuracy > 100 && mtime % 100 !== 0) accuracy = 100;
	else if (accuracy > 1000 && mtime % 1000 !== 0) accuracy = 1000;
	if (accuracy === FS_ACCURACY) return;
	// the accuracy fixes up the entries of every directory
	beforeTimeInfoChange();
	FS_ACCURACY = accuracy;
}

/** @typedef {Watcher<DirectoryWatcherEvents> | Watcher<FileWatcherEvents>} AnyWatcher */

/**
 * @param {AnyWatcher | Set<AnyWatcher>} watchers the watchers of a path
 * @returns {Iterable<AnyWatcher>} them to iterate
 */
function watchersOf(watchers) {
	// a fresh array: a shared one would keep the last watcher, and through
	// it the Watchpack, alive after it is closed
	return watchers instanceof Set ? watchers : [watchers];
}

// How long the synchronous stats of scans may run before they yield to the
// event loop. Scans of many directories often get their listings in the
// same turn of the loop, so they share one budget per turn.
const SCAN_SLICE_MS = 5;
// A synchronous lstat that takes this long suggests a slow file system (a
// network mount): the rest of the scan stats asynchronously, so that the
// threadpool runs several stats in parallel and the loop is not blocked.
const SLOW_STAT_MS = 0.5;

let scanSliceEnd = 0;
let scanSliceOpen = false;
const closeScanSlice = () => {
	scanSliceOpen = false;
};

/**
 * @returns {boolean} true when scans used up their time in this turn of the event loop
 */
function scanSliceExpired() {
	if (!scanSliceOpen) {
		scanSliceOpen = true;
		scanSliceEnd = Date.now() + SCAN_SLICE_MS;
		setImmediate(closeScanSlice);
		return false;
	}
	return Date.now() >= scanSliceEnd;
}

/**
 * Call `fs.lstat` with retries on EBUSY. Transient EBUSY errors are common
 * on Windows when another process (AV scanner, indexer, editor) holds an
 * open handle on the file. See webpack/watchpack#223, #44.
 *
 * The retry count is taken from the `WATCHPACK_RETRIES` env var (default
 * 3, set to "0" or "false" to disable retrying). The hot path is a single
 * `fs.lstat` call with one inline callback; the timer and the recursive
 * call are only scheduled when an EBUSY is actually observed.
 * @param {string} target target path
 * @param {{ closed: boolean, persistent: boolean }} watcher owning watcher (checked between retries; a non-persistent one does not keep the process running while waiting)
 * @param {(err: NodeJS.ErrnoException | null, stats: import("fs").Stats) => void} callback callback
 * @param {number=} remaining retries remaining (defaults to `BUSY_RETRIES`)
 */
function lstatWithRetry(target, watcher, callback, remaining = BUSY_RETRIES) {
	fs.lstat(target, (err, stats) => {
		if (
			err &&
			/** @type {NodeJS.ErrnoException} */ (err).code === "EBUSY" &&
			remaining > 0 &&
			!watcher.closed
		) {
			const timer = setTimeout(
				() => lstatWithRetry(target, watcher, callback, remaining - 1),
				BUSY_RETRY_DELAY,
			);
			if (!watcher.persistent) timer.unref();
			return;
		}
		callback(err, stats);
	});
}

/**
 * Lets one of the links waiting for a real path follow it, trying the next
 * one when a link cannot, e.g. as it was removed meanwhile.
 * @param {SymlinkScope} scope symlink scope
 * @param {string} realPath real path of a symlinked directory nothing follows
 */
function handOverSymlinkTarget(scope, realPath) {
	const waiting = scope.waiting.get(realPath);
	if (waiting === undefined) return;
	for (const [link, watcher] of waiting) {
		waiting.delete(link);
		if (watcher.closed || !watcher.nestedWatching || !watcher.files.has(link)) {
			continue;
		}
		const next = () => {
			if (!scope.owners.has(realPath)) handOverSymlinkTarget(scope, realPath);
		};
		lstatWithRetry(link, watcher, (err, stats) => {
			if (
				err ||
				watcher.closed ||
				!watcher.descends() ||
				!stats.isSymbolicLink() ||
				!watcher.files.has(link)
			) {
				next();
				return;
			}
			watcher.applyStats(link, stats, false, false, "scan (file)", next);
		});
		break;
	}
	if (waiting.size === 0) scope.waiting.delete(realPath);
}

/** @typedef {"add" | "change"} FileChangeKind */
/** @typedef {"add" | "add-dir" | "change" | "unlink" | "unlink-dir"} ChangeKind */

/**
 * @typedef {object} FileWatcherEvents
 * @property {(type: EventType) => void} initial-missing initial missing event
 * @property {(mtime: number, type: EventType, initial: boolean, kind: FileChangeKind, isDirectory?: boolean) => void} change change event, `kind` is "add" when the file appeared, `isDirectory` is true when a directory appeared
 * @property {(type: EventType, isFile?: boolean) => void} remove remove event, `isFile` is true when a file was removed and false for a directory
 * @property {() => void} closed closed event
 */

/**
 * @typedef {object} DirectoryWatcherEvents
 * @property {(type: EventType) => void} initial-missing initial missing event
 * @property {((file: string, mtime: number | null, type: EventType, initial: boolean, kind: ChangeKind) => void)} change change event, `kind` tells an added, changed or removed file or directory
 * @property {(type: EventType) => void} remove remove event
 * @property {() => void} closed closed event
 */

/**
 * @typedef {object} ErrorOwner
 * @property {(err: unknown, seen: Set<unknown>, last: number) => boolean} onError takes an error, true when a listener took it
 */

/**
 * @param {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} watcher watcher
 * @param {unknown} err error
 * @param {Set<unknown>} seen owners already reached
 * @param {number} last seq of the last watcher created when the error happened
 * @returns {boolean} true when a listener took the error
 */
const passErrorToOwner = (watcher, err, seen, last) => {
	const { owner } = /** @type {{ owner: ErrorOwner | undefined }} */ (watcher);
	// a listener may have closed this watcher, or created it, while the error
	// was passed on
	return (
		owner !== undefined &&
		!watcher.closed &&
		watcher.seq <= last &&
		owner.onError(err, seen, last)
	);
};

/**
 * @param {Watcher<EventMap>} watcher watcher
 * @param {string} item a path the scan reports
 * @returns {boolean} true when the watcher gets it reported on attach
 */
const isKnownOnAttach = (watcher, item) =>
	watcher.knownOnAttach !== undefined && watcher.knownOnAttach.has(item);

// the listeners of a watcher, see `Watcher`: as in the object EventEmitter
// makes, no event name is inherited
class WatcherListeners {}
Object.setPrototypeOf(WatcherListeners.prototype, null);
delete (
	/** @type {{ constructor?: unknown }} */ (WatcherListeners.prototype)
		.constructor
);

/**
 * @template {EventMap} T
 * @extends {EventEmitter<EventArguments<T>>}
 */
class Watcher extends EventEmitter {
	/**
	 * @param {DirectoryWatcher} directoryWatcher a directory watcher
	 * @param {string} target a target to watch
	 * @param {number=} startTime start time
	 */
	constructor(directoryWatcher, target, startTime) {
		super();
		// EventEmitter keeps the listeners in an object without prototype, which
		// V8 stores as a dictionary of about 160 bytes; one made by a constructor
		// shares a compact layout with the other watchers. There is a watcher
		// for each watched file, as Node.js streams do for their listeners.
		/** @type {{ _events: WatcherListeners }} */
		(/** @type {unknown} */ (this))._events = new WatcherListeners();
		this.directoryWatcher = directoryWatcher;
		this.path = target;
		// how `path` was spelled when it was given, e.g. with other separators
		this.givenPath = target;
		this.startTime = startTime && +startTime;
		this.closed = false;
		// true once `DirectoryWatcher.watch` counts it, so closing releases it
		this.attached = false;
		/**
		 * what it gets reported on attach with start time 0, until then: the
		 * scan that is reporting one of them right now does not report it again
		 * @type {Set<string> | undefined}
		 */
		this.knownOnAttach = undefined;
		// the attach path already queued the initial removal notification
		this.initialMissingOnAttach = false;
		this.seq = ++watcherSeq;
		// for a watcher of the directory itself: how many levels of its
		// subdirectories are watched too
		this.depth = Infinity;
		/**
		 * whom the listeners of this watcher forward events to, so that they
		 * can be shared functions rather than closures per watcher
		 * @type {unknown}
		 */
		this.owner = undefined;
	}

	/**
	 * @param {number} mtime mtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @returns {boolean} true of start time less than mtile, otherwise false
	 */
	checkStartTime(mtime, initial) {
		const { startTime } = this;
		if (typeof startTime !== "number") return !initial;
		return startTime <= mtime;
	}

	close() {
		// a second close would release the directory watcher once more,
		// while another watcher still uses it
		if (this.closed) return;
		this.closed = true;
		// called directly rather than through a "closed" listener, which
		// would cost a closure per watcher
		if (this.attached) {
			this.directoryWatcher.onWatcherClosed(
				/** @type {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} */
				(/** @type {unknown} */ (this)),
			);
		}
		// @ts-expect-error bad typing in EventEmitter
		this.emit("closed");
	}
}

/** @typedef {Set<string>} InitialScanRemoved */

/** @type {EventType} */
const KNOWN_ON_ATTACH = "watch (initial on attach)";

/**
 * @typedef {object} SymlinkScope
 * @property {Map<string, string>} owners the link that follows each real path
 * @property {Map<string, Map<string, DirectoryWatcher>>} waiting other links to each followed real path, with the directory watcher they are in, to follow one when the owner goes
 */

/**
 * @typedef {object} WatchpackEvents
 * @property {(target: string, mtime: string, type: EventType, initial: boolean) => void} change change event
 * @property {() => void} closed closed event
 */

/**
 * @typedef {object} DirectoryWatcherOptions
 * @property {boolean=} followSymlinks true when need to resolve symlinks and watch symlink and real file, otherwise false
 * @property {IgnoredFunction=} ignored ignore some files from watching (glob pattern or regexp)
 * @property {number | boolean=} poll true when need to enable polling mode for watching, otherwise false
 * @property {boolean=} ignorePermissionErrors false to report errors for entries that cannot be read for lack of permission
 * @property {boolean=} persistent false when watching must not keep the process running, otherwise true
 */

/**
 * @extends {EventEmitter<EventArguments<WatchpackEvents>>}
 */
class DirectoryWatcher extends EventEmitter {
	/**
	 * @param {WatcherManager} watcherManager a watcher manager
	 * @param {string} directoryPath directory path
	 * @param {DirectoryWatcherOptions=} options options
	 */
	constructor(watcherManager, directoryPath, options = {}) {
		super();
		if (FORCE_POLLING) {
			options.poll = FORCE_POLLING;
		}
		/** @type {WatcherManager} */
		this.watcherManager = watcherManager;
		this.options = options;
		// what cannot be read for lack of permission is still handled as
		// missing, but reported too
		this.reportPermissionErrors = options.ignorePermissionErrors === false;
		this.path = directoryPath;
		// `watchers` key of the directory itself, used for every item
		this.pathKey = withoutCase(directoryPath);
		// safeTime is the point in time after which reading is safe to be unchanged
		// timestamp is a value that should be compared with another timestamp (mtime)
		/** @type {Map<string, Entry>} */
		this.files = new Map();
		/** @type {Map<string, number>} */
		this.filesWithoutCase = new Map();
		// whether names in this directory ignore case, learned the first time a
		// watched path differs from a file on disk only by case
		/** @type {boolean | undefined} */
		this.caseInsensitive = undefined;
		/** @type {Map<string, Watcher<DirectoryWatcherEvents> | boolean>} */
		this.directories = new Map();
		// how many directories have each lowercased name
		/** @type {Map<string, number>} */
		this.directoriesWithoutCase = emptyMap();
		// when each directory was noticed, for watchers that attach later
		/** @type {Map<string, number>} */
		this.directorySafeTimes = emptyMap();
		/** @type {Map<string, Watcher<FileWatcherEvents>>} */
		this._symlinkTargetWatchers = emptyMap();
		/** @type {Set<string> | undefined} */
		this._missingSymlinkTargets = undefined;
		this.lastWatchEvent = 0;
		// when an entry was last removed, as polling leaves no other trace of it
		this.lastRemoval = 0;
		this.initialScan = true;
		// called once the initial scan is done, see `whenReady`
		/** @type {undefined | (() => void)[]} */
		this._readyCallbacks = undefined;
		// `whenReady` calls waiting for nested scans, completed on close
		/** @type {undefined | Set<() => void>} */
		this._pendingReady = undefined;
		// `lstat` calls of `followKnownSymlinks` still running, see `whenReady`
		this._pendingSymlinks = 0;
		this.ignored = options.ignored || (() => false);
		this.persistent = options.persistent !== false;
		this.nestedWatching = false;
		// the most levels of subdirectories a watcher of this directory itself
		// asks for, -1 while there is none; nested watching needs at least 1
		this.watchDepth = -1;
		/** @type {number | false} */
		this.polledWatching =
			typeof options.poll === "number"
				? options.poll
				: options.poll
					? 5007
					: false;
		/** @type {undefined | NodeJS.Timeout} */
		this.timeout = undefined;
		/** @type {null | InitialScanRemoved} */
		this.initialScanRemoved = new Set();
		/** @type {undefined | number} */
		this.initialScanFinished = undefined;
		// when a known file was removed, so a watcher attaching later with an
		// earlier start time learns of the removal, as it learns of a change
		/** @type {Map<string, number>} */
		this.removedTimes = emptyMap();
		// the newest removal time `removedTimes` had to drop: a missing path
		// without a removal time may have been removed up to then
		this.droppedRemovalTime = 0;
		// the watchers of a path: most paths have one, kept without a Set
		/** @type {Map<string, AnyWatcher | Set<AnyWatcher>>} */
		this.watchers = new Map();
		/** @type {Watcher<FileWatcherEvents> | null} */
		this.parentWatcher = null;
		/** @type {undefined | NodeJS.Timeout} */
		this.retryTimeout = undefined;
		this.refs = 0;
		/** @type {Map<string, boolean>} */
		this._activeEvents = emptyMap();
		this.closed = false;
		this.scanning = false;
		this.scanAgain = false;
		this.scanAgainInitial = false;
		// false once the directory is known to be missing
		this.exists = true;
		// true once a listing of the directory succeeded: watchers with start
		// time 0 got the directory itself reported as added then
		this._listed = false;
		// whether the removal of the directory was reported to its watchers
		this.removalReported = false;
		// for followSymlinks: real paths of this directory and of the symlinked
		// directories nested watching followed to reach it, to stop at a cycle
		/** @type {string[] | undefined} */
		this.realChain = undefined;
		// for followSymlinks: real paths of the symlinked directories followed
		// in the tree of nested watchers this one is in, so each is followed
		// once, by the link that holds it
		/** @type {SymlinkScope | undefined} */
		this.symlinkScope = undefined;
		// for followSymlinks: real path of each symlinked directory followed here
		/** @type {Map<string, string> | undefined} */
		this._followedSymlinkDirs = undefined;
		// for followSymlinks: the latest symlink resolution of each item, to
		// drop one that a newer observation of the item superseded
		/** @type {Map<string, number> | undefined} */
		this._symlinkResolutions = undefined;
		// for followSymlinks: symlinks stored before nested watching started
		// during the initial scan, followed once it completes
		this._followSymlinksAfterScan = false;
		// counts removals of the directory, so a listing that started before
		// one does not mark the directory as present
		this._removals = 0;
		// with `ignorePermissionErrors: false`: the error reported for each
		// entry that cannot be read, for watchers that attach later
		/** @type {Map<string, NodeJS.ErrnoException> | undefined} */
		this._permissionErrors = undefined;

		this.createWatcher();
		this.doScan(true);
	}

	createWatcher() {
		try {
			if (this.polledWatching) {
				/** @type {EventSourceWatcher} */
				(this.watcher) = /** @type {EventSourceWatcher} */ ({
					close: () => {
						if (this.timeout) {
							clearTimeout(this.timeout);
							this.timeout = undefined;
						}
					},
				});
			} else {
				if (IS_OSX) {
					this.watchInParentDirectory();
				}
				this.watcher =
					/** @type {EventSourceWatcher} */
					(watchEventSource.watch(this.path, this.persistent));
				this.watcher.on("change", this.onWatchEvent.bind(this));
				this.watcher.on("error", this.onWatcherError.bind(this));
				// events lost while the event source restarted show up in a scan
				this.watcher.on("rescan", () => {
					if (this.closed || this.initialScan) return;
					this.doScan(false);
				});
			}
		} catch (err) {
			this.onWatcherError(err);
		}
	}

	/**
	 * @template {(watcher: Watcher<EventMap>) => void} T
	 * @param {string} path path
	 * @param {T} fn function
	 */
	forEachWatcher(path, fn) {
		const watchers = this.watchers.get(
			path === this.path ? this.pathKey : withoutCase(path),
		);
		if (watchers === undefined) return;
		if (!(watchers instanceof Set)) {
			fn(/** @type {Watcher<EventMap>} */ (watchers));
			return;
		}
		// a listener can add watchers, e.g. by starting another Watchpack, or
		// close them: only call the watchers there were, while they are open
		const last = watcherSeq;
		for (const w of watchers) {
			if (this.closed) return;
			if (w.seq <= last && !w.closed) fn(w);
		}
	}

	/**
	 * Emits "remove" to the watchers of a removed item.
	 * @param {string} itemPath an item path
	 * @param {EventType} type event type
	 * @param {boolean} isFile true when a file was removed, not a directory
	 */
	emitRemove(itemPath, type, isFile) {
		const key = withoutCase(itemPath);
		const watchers = this.watchers.get(key);
		if (watchers === undefined) return;
		let otherCaseExists = this.filesWithoutCase.has(key);
		if (!otherCaseExists) {
			for (const directory of this.directories.keys()) {
				if (withoutCase(directory) === key) {
					otherCaseExists = true;
					break;
				}
			}
		}
		if (!otherCaseExists) {
			this.forEachWatcher(itemPath, (w) => w.emit("remove", type, isFile));
		} else if (!fs.existsSync(itemPath)) {
			// a name that differs only in case is another file on a
			// case-sensitive file system: only this name was removed
			this.forEachWatcher(itemPath, (w) => {
				if (w.path === itemPath) w.emit("remove", type, isFile);
			});
		}
	}

	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type even type
	 */
	setMissing(itemPath, initial, type) {
		if (this.initialScan) {
			/** @type {InitialScanRemoved} */
			(this.initialScanRemoved).add(itemPath);
		}
		// a symlink resolution still running is out of date now
		if (this._symlinkResolutions !== undefined) {
			this._symlinkResolutions.delete(itemPath);
		}

		this.removeDirectory(itemPath, initial, type);
		this.removeFile(itemPath, initial, type);
	}

	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type event type
	 */
	removeDirectory(itemPath, initial, type) {
		const oldDirectory = this.directories.get(itemPath);
		if (oldDirectory) {
			this.deleteDirectoryEntry(itemPath);
			this.directorySafeTimes.delete(itemPath);
			if (!initial) {
				this.setRemovedTime(itemPath);
				this.lastRemoval = Date.now();
			}
			this.unfollowSymlinkDirectory(itemPath);
			if (typeof oldDirectory !== "boolean") oldDirectory.close();
			if (this.closed) return;
			this.emitRemove(itemPath, type, false);
			if (!initial) {
				this.forEachWatcher(this.path, (w) =>
					w.emit("change", itemPath, null, type, initial, "unlink-dir"),
				);
			}
		}
	}

	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type event type
	 */
	removeFile(itemPath, initial, type) {
		const oldFile = this.files.get(itemPath);
		if (oldFile) {
			beforeTimeInfoChange(this);
			this.files.delete(itemPath);
			if (this._missingSymlinkTargets !== undefined) {
				this._missingSymlinkTargets.delete(itemPath);
			}
			if (this._symlinkTargetWatchers.size > 0) {
				this.updateSymlinkTarget(itemPath, null);
			}
			this.forgetWaitingSymlink(itemPath);
			if (!initial) {
				this.setRemovedTime(itemPath);
				this.lastRemoval = Date.now();
			}
			const key = withoutCase(itemPath);
			const count = /** @type {number} */ (this.filesWithoutCase.get(key)) - 1;
			if (count <= 0) {
				this.filesWithoutCase.delete(key);
			} else {
				this.filesWithoutCase.set(key, count);
			}
			this.emitRemove(itemPath, type, true);

			if (!initial) {
				this.forEachWatcher(this.path, (w) =>
					w.emit("change", itemPath, null, type, initial, "unlink"),
				);
			}
		}
	}

	/**
	 * Remembers when a file or directory was removed, for watchers that attach
	 * later.
	 * @param {string} itemPath an item path
	 */
	setRemovedTime(itemPath) {
		const key = withoutCase(itemPath);
		// keep the map ordered by time, so the oldest removal goes first
		if (isShared(this.removedTimes)) this.removedTimes = new Map();
		this.removedTimes.delete(key);
		this.removedTimes.set(key, Date.now());
		if (this.removedTimes.size > MAX_REMOVED_TIMES) {
			const oldest = /** @type {string} */ (
				this.removedTimes.keys().next().value
			);
			this.droppedRemovalTime = /** @type {number} */ (
				this.removedTimes.get(oldest)
			);
			this.removedTimes.delete(oldest);
		}
	}

	/**
	 * @param {string} target a target to set file time
	 * @param {number} mtime mtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {boolean} ignoreWhenEqual true to ignore when equal, otherwise false
	 * @param {EventType} type type
	 */
	setFileTime(target, mtime, initial, ignoreWhenEqual, type) {
		const now = Date.now();

		if (this.ignored(target)) return;

		// a directory was replaced by a file
		if (this.directories.has(target)) {
			this.removeDirectory(target, initial, type);
			if (this.closed) return;
		}

		const old = this.files.get(target);

		let safeTime;
		let accuracy;
		if (initial) {
			safeTime = Math.min(now, mtime) + FS_ACCURACY;
			accuracy = FS_ACCURACY;
		} else {
			safeTime = now;
			accuracy = 0;

			if (old && old.timestamp === mtime && mtime + FS_ACCURACY < now) {
				// We are sure that mtime is untouched
				// This can be caused by some file attribute change
				// e. g. when access time has been changed
				// but the file content is untouched
				return;
			}
		}

		if (ignoreWhenEqual && old && old.timestamp === mtime) return;

		beforeTimeInfoChange(this);
		this.files.set(target, {
			safeTime,
			accuracy,
			timestamp: mtime,
		});

		if (!old) {
			const key = withoutCase(target);
			this.removedTimes.delete(key);
			const count = this.filesWithoutCase.get(key);
			this.filesWithoutCase.set(key, (count || 0) + 1);
			if (count !== undefined) {
				// There is already a file with case-insensitive-equal name
				// On a case-insensitive filesystem we may miss the renaming
				// when only casing is changed.
				// To be sure that our information is correct
				// we trigger a rescan here
				this.doScan(false);
			}

			this.forEachWatcher(target, (w) => {
				if (initial && isKnownOnAttach(w, target)) return;
				if (!initial || w.checkStartTime(safeTime, initial)) {
					w.emit("change", mtime, type, initial, "add");
				}
			});
		} else if (!initial) {
			this.forEachWatcher(target, (w) =>
				w.emit("change", mtime, type, initial, "change"),
			);
		}
		const kind = old ? "change" : "add";
		this.forEachWatcher(this.path, (w) => {
			if (initial && isKnownOnAttach(w, target)) return;
			if (!initial || w.checkStartTime(safeTime, initial)) {
				w.emit("change", target, safeTime, type, initial, kind);
			}
		});
	}

	/**
	 * @param {string} directoryPath directory path
	 * @param {number} birthtime birthtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type even type
	 * @param {string=} realPath real path of a symlinked directory that is followed
	 */
	setDirectory(directoryPath, birthtime, initial, type, realPath) {
		if (this.ignored(directoryPath)) return;
		if (directoryPath === this.path) {
			if (!initial) {
				this.forEachWatcher(this.path, (w) =>
					w.emit("change", directoryPath, birthtime, type, initial, "change"),
				);
			}
		} else {
			// a file (or a symlink to one) was replaced by a directory
			if (this.files.has(directoryPath)) {
				this.removeFile(directoryPath, initial, type);
				if (this.closed) return;
			}
			const old = this.directories.get(directoryPath);
			if (!old) {
				const now = Date.now();

				if (this.descends()) {
					this.createNestedWatcher(directoryPath, realPath, !initial);
				} else {
					this.setDirectoryEntry(directoryPath, true);
				}

				const safeTime = initial ? Math.min(now, birthtime) + FS_ACCURACY : now;
				// when it was noticed, not created: a poll can notice it after the
				// next build started, which then did not see it either
				if (isShared(this.directorySafeTimes)) {
					this.directorySafeTimes = new Map();
				}
				this.directorySafeTimes.set(directoryPath, safeTime);

				this.forEachWatcher(directoryPath, (w) => {
					if (initial && isKnownOnAttach(w, directoryPath)) return;
					if (!initial || w.checkStartTime(safeTime, false)) {
						w.emit("change", birthtime, type, initial, "add", true);
					}
				});
				this.forEachWatcher(this.path, (w) => {
					if (initial && isKnownOnAttach(w, directoryPath)) return;
					if (!initial || w.checkStartTime(safeTime, initial)) {
						w.emit("change", directoryPath, safeTime, type, initial, "add-dir");
					}
				});
				if (!initial) this.reportKnownContent(directoryPath, type);
			}
		}
	}

	/**
	 * Reports what is known already in a directory that appeared, when its
	 * nested watcher was reused: another watcher may have scanned it before,
	 * so no scan reports its content again. Later scan results come as events.
	 * @param {string} directoryPath directory path
	 * @param {EventType} type event type
	 */
	reportKnownContent(directoryPath, type) {
		const watcher = this.directories.get(directoryPath);
		if (watcher === undefined || typeof watcher === "boolean") return;
		/** @type {Map<string, Entry>} */
		const files = new Map();
		/** @type {string[]} */
		const directories = [];
		watcher.directoryWatcher.collectScanned(files, directories);
		for (const directory of directories) {
			this.forEachWatcher(this.path, (w) =>
				w.emit("change", directory, Date.now(), type, false, "add-dir"),
			);
		}
		for (const [file, entry] of files) {
			this.forEachWatcher(this.path, (w) =>
				w.emit("change", file, entry.timestamp, type, false, "add"),
			);
		}
	}

	/**
	 * What the scans found in this directory and in the nested ones: only
	 * real names, not the paths that watchers subscribed to (on a
	 * case-insensitive file system those can name a file in other casing)
	 * @param {Map<string, Entry>} files files found
	 * @param {string[]} directories directories found
	 */
	collectScanned(files, directories) {
		for (const [file, entry] of this.files) files.set(file, entry);
		for (const [directory, watcher] of this.directories) {
			const nested = typeof watcher === "boolean" ? undefined : watcher;
			// a nested watcher can see its removal before this one rescans
			if (nested !== undefined && !nested.directoryWatcher.exists) continue;
			directories.push(directory);
			if (nested !== undefined) {
				nested.directoryWatcher.collectScanned(files, directories);
			}
		}
	}

	/**
	 * @param {string} directoryPath directory path
	 * @param {string=} realPath real path of a symlinked directory that is followed
	 * @param {boolean=} appeared true when the directory appeared after the initial scan: all its content is new then
	 */
	createNestedWatcher(directoryPath, realPath, appeared = false) {
		const watcher = this.watcherManager.watchDirectory(
			directoryPath,
			1,
			this.watchDepth - 1,
		);
		// errors in the nested directory reach the watchers of this one
		watcher.owner = this;
		if (this.options.followSymlinks) {
			const { directoryWatcher } = watcher;
			if (directoryWatcher.symlinkScope === undefined) {
				directoryWatcher.symlinkScope = this.getSymlinkScope();
			}
			if (realPath) {
				directoryWatcher.realChain = [...this.getRealChain(), realPath];
			} else if (directoryWatcher.realChain === undefined) {
				directoryWatcher.realChain = this.realChain;
			}
		}
		watcher.on("change", (target, mtime, type, initial, kind) => {
			// what the first scan of a directory that just appeared finds was
			// created after it, whatever its time: report it like any change
			if (appeared) initial = false;
			this.forEachWatcher(this.path, (w) => {
				if (
					!initial ||
					w.checkStartTime(/** @type {number} */ (mtime), initial)
				) {
					w.emit("change", target, mtime, type, initial, kind);
				}
			});
		});
		this.setDirectoryEntry(directoryPath, watcher);
	}

	/**
	 * @returns {boolean} true while subdirectories are watched too: a watcher of this directory itself asks for at least one level of them
	 */
	descends() {
		return this.nestedWatching && this.watchDepth > 0;
	}

	/**
	 * Watches as many levels of subdirectories as the watchers of this
	 * directory itself ask for, after one of them was added or closed or
	 * asks for another depth.
	 */
	updateNesting() {
		const watchers = this.watchers.get(this.pathKey);
		let depth = -1;
		if (watchers instanceof Set) {
			for (const w of watchers) depth = Math.max(depth, w.depth);
		} else if (watchers !== undefined) {
			depth = watchers.depth;
		}
		if (depth === this.watchDepth) return;
		const descended = this.descends();
		this.watchDepth = depth;
		if (depth < 0) {
			this.setNestedWatching(false);
		} else if (!this.nestedWatching) {
			this.setNestedWatching(true);
		} else if (depth === 0) {
			// it descended before, as it nested and asked for more levels
			this.stopDescending();
		} else if (descended) {
			for (const w of this.directories.values()) {
				if (typeof w === "boolean") continue;
				w.depth = depth - 1;
				w.directoryWatcher.updateNesting();
			}
		} else {
			this.startDescending();
			// symlinked directories seen before are only followed while
			// descending
			this.followSymlinksLater();
		}
	}

	/**
	 * Watches the subdirectories, after nested watching started or the
	 * watchers of this directory itself asked for subdirectories again.
	 */
	startDescending() {
		const followed = this._followedSymlinkDirs;
		for (const directory of this.directories.keys()) {
			const realPath = followed && followed.get(directory);
			// a link follows its target again only when no other link took it
			if (
				realPath !== undefined &&
				!this.followSymlinkDirectory(directory, realPath)
			) {
				continue;
			}
			this.createNestedWatcher(directory, realPath);
		}
	}

	/**
	 * Stops watching the subdirectories, once no watcher of this directory
	 * itself asks for them. The symlinked directories it followed are left to
	 * other links.
	 */
	stopDescending() {
		beforeTimeInfoChange(this);
		const watchers = [];
		for (const [directory, watcher] of this.directories) {
			if (typeof watcher === "boolean") continue;
			watchers.push(watcher);
			this.directories.set(directory, true);
		}
		// kept, to follow them again when descending again
		const followed = this._followedSymlinkDirs;
		if (followed !== undefined) {
			for (const [itemPath, realPath] of followed) {
				this.releaseSymlinkTarget(realPath, itemPath);
			}
		}
		this.leaveSymlinkWaiting();
		for (const w of watchers) w.close();
	}

	/**
	 * Links of this directory that wait for another link to give up a
	 * symlinked directory wait no more.
	 */
	leaveSymlinkWaiting() {
		const scope = this.symlinkScope;
		if (scope === undefined || scope.waiting.size === 0) return;
		for (const [realPath, waiting] of scope.waiting) {
			for (const [link, watcher] of waiting) {
				if (watcher === this) waiting.delete(link);
			}
			if (waiting.size === 0) scope.waiting.delete(realPath);
		}
	}

	/**
	 * Follows the symlinks among the known files, now or once the initial
	 * scan is done.
	 */
	followSymlinksLater() {
		if (!this.options.followSymlinks) return;
		if (this.initialScan) {
			this._followSymlinksAfterScan = true;
		} else {
			this.followKnownSymlinks();
		}
	}

	/**
	 * @param {boolean} flag true when nested, otherwise false
	 */
	setNestedWatching(flag) {
		if (this.nestedWatching !== flag) {
			beforeTimeInfoChange(this);
			if (flag) {
				this.nestedWatching = true;
				// without a watcher of the directory itself there is no depth
				if (this.watchDepth < 0) this.watchDepth = Infinity;
				if (this.descends()) this.startDescending();
				// symlinks seen before are only followed while nested watching
				this.followSymlinksLater();
			} else {
				this.stopDescending();
				this.nestedWatching = false;
				const targetWatchers = [...this._symlinkTargetWatchers.values()];
				this._symlinkTargetWatchers.clear();
				this._missingSymlinkTargets = undefined;
				for (const w of targetWatchers) w.close();
			}
		}
	}

	/**
	 * Follows the symlinks among the known files, once nested watching starts
	 * after they were scanned.
	 */
	followKnownSymlinks() {
		const settle = () => {
			if (--this._pendingSymlinks === 0) this.flushReadyCallbacks();
		};
		for (const file of this.files.keys()) {
			this._pendingSymlinks++;
			fs.lstat(file, (err, stats) => {
				if (
					this.closed ||
					!this.nestedWatching ||
					err ||
					!stats.isSymbolicLink() ||
					!this.files.has(file)
				) {
					settle();
					return;
				}
				this.applyStats(file, stats, true, true, "scan (file)", settle);
			});
		}
	}

	/**
	 * @returns {SymlinkScope} the symlinked directories followed in this tree
	 */
	getSymlinkScope() {
		if (this.symlinkScope === undefined) {
			this.symlinkScope = { owners: new Map(), waiting: new Map() };
		}
		return this.symlinkScope;
	}

	/**
	 * @returns {string[]} real paths of this directory and of the symlinked directories followed to reach it
	 */
	getRealChain() {
		if (this.realChain === undefined) {
			let realPath = this.path;
			try {
				realPath = fs.realpathSync(this.path);
			} catch (_err) {
				// keep the path as it is
			}
			this.realChain = [realPath];
		}
		return this.realChain;
	}

	/**
	 * Whether a symlinked directory is followed by nested watching: not when
	 * it is, or holds, a directory already on the way here (a cycle), and not
	 * when another link in this tree already follows it (in linked workspaces
	 * the links between packages would otherwise be followed along every
	 * path, a number of watchers that grows exponentially).
	 * @param {string} itemPath path of the symlink
	 * @param {string} realPath real path of its target directory
	 * @returns {boolean} true when it is followed
	 */
	followSymlinkDirectory(itemPath, realPath) {
		for (const item of this.getRealChain()) {
			if (isSameOrInside(realPath, item)) return false;
		}
		const scope = this.getSymlinkScope();
		const link = scope.owners.get(realPath);
		if (link !== undefined && link !== itemPath) {
			let waiting = scope.waiting.get(realPath);
			if (waiting === undefined) {
				waiting = new Map();
				scope.waiting.set(realPath, waiting);
			}
			waiting.set(itemPath, this);
			return false;
		}
		if (this._followedSymlinkDirs === undefined) {
			this._followedSymlinkDirs = new Map();
		}
		const old = this._followedSymlinkDirs.get(itemPath);
		if (old !== undefined && old !== realPath) {
			this.releaseSymlinkTarget(old, itemPath);
		}
		const waiting = scope.waiting.get(realPath);
		if (
			waiting !== undefined &&
			waiting.delete(itemPath) &&
			waiting.size === 0
		) {
			scope.waiting.delete(realPath);
		}
		scope.owners.set(realPath, itemPath);
		this._followedSymlinkDirs.set(itemPath, realPath);
		return true;
	}

	/**
	 * Lets another link to a real path follow it, once the link that
	 * followed it no longer does.
	 * @param {string} realPath real path of a symlinked directory
	 * @param {string} itemPath the link that followed it
	 */
	releaseSymlinkTarget(realPath, itemPath) {
		const scope = this.getSymlinkScope();
		if (scope.owners.get(realPath) !== itemPath) return;
		scope.owners.delete(realPath);
		handOverSymlinkTarget(scope, realPath);
	}

	/**
	 * Forgets a link that waited to follow a symlinked directory.
	 * @param {string} itemPath path of the link
	 */
	forgetWaitingSymlink(itemPath) {
		const scope = this.symlinkScope;
		if (scope === undefined || scope.waiting.size === 0) return;
		for (const [realPath, waiting] of scope.waiting) {
			if (waiting.get(itemPath) !== this) continue;
			waiting.delete(itemPath);
			if (waiting.size === 0) scope.waiting.delete(realPath);
		}
	}

	/**
	 * @param {string} itemPath path of a directory entry that is no longer followed as a symlinked directory
	 */
	unfollowSymlinkDirectory(itemPath) {
		const followed = this._followedSymlinkDirs;
		if (followed === undefined) return;
		const realPath = followed.get(itemPath);
		if (realPath === undefined) return;
		followed.delete(itemPath);
		this.releaseSymlinkTarget(realPath, itemPath);
	}

	/**
	 * Watches the target of a symlink to a file outside this directory, or
	 * stops watching the old one.
	 * @param {string} itemPath path of the symlink
	 * @param {string | null} realPath real path of its target, null when there is none to watch
	 */
	updateSymlinkTarget(itemPath, realPath) {
		const old = this._symlinkTargetWatchers.get(itemPath);
		if (old !== undefined) {
			if (realPath !== null && old.path === realPath) return;
			this._symlinkTargetWatchers.delete(itemPath);
			old.close();
		}
		if (
			realPath === null ||
			this.closed ||
			!this.nestedWatching ||
			!this.options.followSymlinks
		) {
			return;
		}
		const w = this.watcherManager.watchFile(realPath, Date.now());
		if (w) {
			w.owner = this;
			w.on("change", (mtime, type) => {
				// only the catch-up on attach was filtered before change events
				// carried `initial`; a target that appears still counts
				if (type === "watch (outdated on attach)") return;
				if (!this.onSymlinkTargetChange(itemPath, type, false, mtime)) {
					this.setFileTime(itemPath, mtime, false, false, type);
				}
			});
			w.on("remove", (type) => {
				// The link still exists. Invalidate its contents, keeping the
				// target watcher so that recreation is reported too.
				this.onSymlinkTargetChange(itemPath, type, true);
			});
			if (isShared(this._symlinkTargetWatchers)) {
				this._symlinkTargetWatchers = new Map();
			}
			this._symlinkTargetWatchers.set(itemPath, w);
		}
	}

	/**
	 * Invalidates a symlink whose target disappeared or reappeared. The link
	 * remains present, with its timestamp preserved on removal for later polls.
	 * @param {string} itemPath path of the symlink
	 * @param {EventType} type event type
	 * @param {boolean} missing true when the target disappeared, false when it reappeared
	 * @param {number=} mtime timestamp to record when it reappeared
	 * @returns {boolean} true when the transition was reported
	 */
	onSymlinkTargetChange(itemPath, type, missing, mtime) {
		if (this.ignored(itemPath)) return false;
		const entry = this.files.get(itemPath);
		if (entry === undefined) return false;
		if (missing) {
			if (this._missingSymlinkTargets === undefined) {
				this._missingSymlinkTargets = new Set();
			}
			if (this._missingSymlinkTargets.has(itemPath)) return false;
			this._missingSymlinkTargets.add(itemPath);
		} else if (
			this._missingSymlinkTargets === undefined ||
			!this._missingSymlinkTargets.delete(itemPath)
		) {
			return false;
		}
		const now = Date.now();
		const nextEntry = {
			safeTime: now,
			accuracy: 0,
			timestamp: mtime === undefined ? entry.timestamp : mtime,
		};
		beforeTimeInfoChange(this);
		this.files.set(itemPath, nextEntry);
		// Target loss is an invalidation, not a write to the intact link.
		const eventType = missing ? "watch (symlink target missing)" : type;
		this.forEachWatcher(itemPath, (w) =>
			w.emit("change", nextEntry.timestamp, eventType, false, "change"),
		);
		this.forEachWatcher(this.path, (w) =>
			w.emit(
				"change",
				itemPath,
				nextEntry.safeTime,
				eventType,
				false,
				"change",
			),
		);
		return true;
	}

	/**
	 * Resolves a symlink for nested watching with followSymlinks.
	 * @param {string} itemPath path of the symlink
	 * @param {(kind: "file" | "directory" | "other" | "stale", realPath?: string, targetStats?: import("fs").Stats, previous?: string) => void} callback called with what the symlink is followed as, "stale" when a newer observation of it superseded this one, and the real path it followed before
	 */
	resolveSymlink(itemPath, callback) {
		if (this._symlinkResolutions === undefined) {
			this._symlinkResolutions = new Map();
		}
		const resolutions = this._symlinkResolutions;
		const seq = (resolutions.get(itemPath) || 0) + 1;
		resolutions.set(itemPath, seq);
		const isStale = () => {
			if (resolutions.get(itemPath) !== seq) return true;
			resolutions.delete(itemPath);
			return false;
		};
		// once closed, "stale" still completes the callback, e.g. to hand a
		// symlinked directory over to another link
		fs.realpath(itemPath, (err, realPath) => {
			if (this.closed) {
				callback("stale");
				return;
			}
			if (err || !realPath || isSamePath(path.dirname(realPath), this.path)) {
				callback(isStale() ? "stale" : "other");
				return;
			}
			// Cycle protection: when the symlink's target is the symlink path
			// itself or one of its ancestors, descending would create an
			// unbounded chain of `DirectoryWatcher`s as we walk back into
			// territory we are already watching. Treat the symlink as a plain
			// entry instead so the symlink itself is still tracked but no
			// recursion happens.
			const rel = path.relative(realPath, itemPath);
			if (!path.isAbsolute(rel) && !isOutside(rel)) {
				callback(isStale() ? "stale" : "other");
				return;
			}
			fs.stat(realPath, (err2, targetStats) => {
				if (this.closed) {
					callback("stale");
					return;
				}
				if (isStale()) {
					callback("stale");
					return;
				}
				const previous =
					this._followedSymlinkDirs && this._followedSymlinkDirs.get(itemPath);
				if (err2 || !targetStats) {
					callback("other");
				} else if (targetStats.isFile()) {
					callback("file", realPath);
				} else if (
					targetStats.isDirectory() &&
					// checked now: descending may have stopped meanwhile
					this.descends() &&
					this.followSymlinkDirectory(itemPath, realPath)
				) {
					callback("directory", realPath, targetStats, previous);
				} else {
					callback("other");
				}
			});
		});
	}

	/**
	 * Applies what lstat says about an item of this directory.
	 * @param {string} itemPath an item path
	 * @param {import("fs").Stats} stats lstat of the item
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {boolean} scan true when the item was seen in a scan, false for an event
	 * @param {EventType} type event type, for an event
	 * @param {() => void} callback called once applied
	 */
	applyStats(itemPath, stats, initial, scan, type, callback) {
		// it can be read now
		if (this._permissionErrors !== undefined) {
			this.forgetPermissionError(itemPath);
		}
		// before a symlink is resolved: an ignored link must not claim its target
		if (this.ignored(itemPath)) {
			callback();
			return;
		}
		/**
		 * @param {string | null} realPath resolved real path for an outside-dir symlink target
		 */
		const apply = (realPath) => {
			if (this.closed) return;
			if (stats.isFile() || stats.isSymbolicLink()) {
				ensureFsAccuracy(stats);
				this.unfollowSymlinkDirectory(itemPath);
				const mtime = +stats.mtime || +stats.ctime || 1;
				if (
					realPath === null ||
					!this.onSymlinkTargetChange(itemPath, type, false, mtime)
				) {
					this.setFileTime(
						itemPath,
						mtime,
						initial,
						scan,
						scan ? "scan (file)" : type,
					);
				}
				if (
					!stats.isSymbolicLink() &&
					this._missingSymlinkTargets !== undefined
				) {
					this._missingSymlinkTargets.delete(itemPath);
				}
				if (
					stats.isSymbolicLink() &&
					realPath === null &&
					this._symlinkTargetWatchers.has(itemPath)
				) {
					// A poll can notice the dangling link before the target watcher
					// notices its removal. Report the transition before closing it.
					this.onSymlinkTargetChange(itemPath, type, true);
				}
				if (realPath !== null || this._symlinkTargetWatchers.size > 0) {
					this.updateSymlinkTarget(itemPath, realPath);
				}
			} else if (
				stats.isDirectory() &&
				(!scan || !initial || !this.directories.has(itemPath))
			) {
				// mtime, not birthtime: FAT keeps creation times finer than
				// modification times, so only mtime shows the real accuracy
				ensureFsAccuracy(stats);
				this.setDirectory(
					itemPath,
					+stats.birthtime || 1,
					initial,
					scan ? "scan (dir)" : type,
				);
			}
			callback();
		};
		if (
			this.options.followSymlinks &&
			this.nestedWatching &&
			stats.isSymbolicLink()
		) {
			// readiness waits for every resolution, also for one that an event
			// started and that superseded one of `followKnownSymlinks`
			this._pendingSymlinks++;
			const applied = callback;
			callback = () => {
				applied();
				if (--this._pendingSymlinks === 0) this.flushReadyCallbacks();
			};
			this.resolveSymlink(itemPath, (kind, realPath, targetStats, previous) => {
				if (kind === "stale") {
					callback();
					return;
				}
				if (kind !== "directory") {
					apply(kind === "file" ? /** @type {string} */ (realPath) : null);
					return;
				}
				const dirStats = /** @type {import("fs").Stats} */ (targetStats);
				// Treat a symlink whose target is a directory as a nested
				// watched directory so files inside the target propagate change
				// events to the symlink path.
				ensureFsAccuracy(dirStats);
				if (this._symlinkTargetWatchers.size > 0) {
					this.updateSymlinkTarget(itemPath, null);
				}
				const oldWatcher = this.directories.get(itemPath);
				const retargeted =
					previous !== undefined &&
					previous !== realPath &&
					oldWatcher !== undefined;
				if (retargeted) {
					// the link points elsewhere now, the nested watcher at the old target
					this.deleteDirectoryEntry(itemPath);
					this.directorySafeTimes.delete(itemPath);
					if (typeof oldWatcher !== "boolean") oldWatcher.close();
					if (this.closed) return;
				}
				this.setDirectory(
					itemPath,
					+dirStats.birthtime || +stats.birthtime || 1,
					initial && !retargeted,
					scan && !retargeted ? "scan (dir)" : type,
					realPath,
				);
				if (retargeted) {
					const w = this.directories.get(itemPath);
					// still open for another watcher, it watches the old target
					if (
						w !== undefined &&
						typeof w !== "boolean" &&
						w.directoryWatcher.refs > 1
					) {
						w.directoryWatcher.restartWatcher();
					}
				}
				callback();
			});
			return;
		}
		apply(null);
	}

	/**
	 * @param {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} watcher a watcher of this directory watcher that was closed
	 */
	onWatcherClosed(watcher) {
		beforeTimeInfoChange(this);
		if (--this.refs <= 0) {
			this.close();
			return;
		}
		const target = watcher.path;
		const key = withoutCase(target);
		const watchers = this.watchers.get(key);
		if (watchers === undefined) return;
		if (watchers instanceof Set) {
			watchers.delete(watcher);
			if (watchers.size === 1) {
				this.watchers.set(
					key,
					/** @type {AnyWatcher} */ (watchers.values().next().value),
				);
			}
		} else if (watchers !== watcher) {
			return;
		} else {
			this.watchers.delete(key);
		}
		// the others may ask for fewer levels of subdirectories
		if (this.path === target) this.updateNesting();
	}

	/**
	 * @param {string} target a target to watch
	 * @param {number=} startTime start time
	 * @param {number=} depth for this directory itself: how many levels of its subdirectories are watched too, all by default
	 * @returns {Watcher<DirectoryWatcherEvents> | Watcher<FileWatcherEvents>} watcher
	 */
	watch(target, startTime, depth = Infinity) {
		beforeTimeInfoChange(this);
		const key = withoutCase(target);
		this.refs++;
		const watcher =
			/** @type {AnyWatcher} */
			(new Watcher(this, target, startTime));
		watcher.attached = true;
		watcher.depth = depth;
		const watchers = this.watchers.get(key);
		if (watchers === undefined) {
			this.watchers.set(key, watcher);
		} else if (watchers instanceof Set) {
			watchers.add(watcher);
		} else {
			this.watchers.set(key, new Set([watchers, watcher]));
		}
		let safeTime;
		if (target === this.path) {
			this.updateNesting();
			// changes in subdirectories make the directory outdated too
			safeTime = this.getSafeTime(new Set());
		} else {
			const entry = this.files.get(target);
			if (entry) {
				safeTime = fixupEntryAccuracy(this.files, target, entry).safeTime;
			} else {
				// a directory that appeared while no watcher listened, e.g. during
				// a build whose paused watcher is replaced by this one; internal
				// watchers attach with start time 1 to wait for a directory to
				// appear, which one already known is not
				safeTime =
					(startTime && startTime > 1 && this.directorySafeTimes.get(target)) ||
					0;
			}
		}
		if (safeTime) {
			if (startTime && safeTime >= startTime) {
				process.nextTick(() => {
					if (this.closed) return;
					if (target === this.path) {
						/** @type {Watcher<DirectoryWatcherEvents>} */
						(watcher).emit(
							"change",
							target,
							safeTime,
							"watch (outdated on attach)",
							true,
							"change",
						);
					} else {
						/** @type {Watcher<FileWatcherEvents>} */
						(watcher).emit(
							"change",
							safeTime,
							"watch (outdated on attach)",
							true,
							"change",
						);
					}
				});
			}
		} else if (this.initialScan) {
			if (
				/** @type {InitialScanRemoved} */
				(this.initialScanRemoved).has(target)
			) {
				watcher.initialMissingOnAttach = true;
				process.nextTick(() => {
					if (
						this.closed ||
						watcher.closed ||
						this.files.has(target) ||
						this.directories.has(target)
					) {
						return;
					}
					watcher.emit("remove");
				});
			}
		} else if (
			target !== this.path &&
			!this.directories.has(target) &&
			(watcher.checkStartTime(
				/** @type {number} */
				(this.initialScanFinished),
				false,
			) ||
				watcher.checkStartTime(
					this.removedTimes.get(withoutCase(target)) || this.droppedRemovalTime,
					false,
				)) &&
			// a known directory named in other casing is not missing
			this.getDirectoryWithOtherCase(target) === undefined
		) {
			process.nextTick(() => {
				if (this.closed) return;
				watcher.emit("initial-missing", "watch (missing on attach)");
			});
		}
		if (startTime === 0) {
			// with start time 0 everything is new, also what a scan for another
			// watcher found before this one attached, even a scan still running:
			// no scan reports it again, except the entry it reports right now,
			// which skips this watcher. What it finds from now on reaches this
			// watcher as usual, so take what is known now.
			const known = this.collectKnown(target);
			// the directory itself first, once a listing found it
			if (target === this.path && this._listed && this.exists) {
				known.unshift([this.path, Date.now(), "add-dir"]);
			}
			if (known.length > 0) {
				watcher.knownOnAttach = new Set(
					known.map(([item]) => (item === undefined ? target : item)),
				);
				process.nextTick(() => {
					watcher.knownOnAttach = undefined;
					if (this.closed) return;
					for (const [item, mtime, kind] of known) {
						if (watcher.closed) return;
						if (item === undefined) {
							/** @type {Watcher<FileWatcherEvents>} */
							(watcher).emit("change", mtime, KNOWN_ON_ATTACH, true, "add");
						} else {
							/** @type {Watcher<DirectoryWatcherEvents>} */
							(watcher).emit(
								"change",
								item,
								mtime,
								KNOWN_ON_ATTACH,
								true,
								kind,
							);
						}
					}
				});
			}
		}
		if (this.reportPermissionErrors) this.replayPermissionErrors(watcher);
		return watcher;
	}

	/**
	 * Reports the directory itself as added to its watchers with start time 0,
	 * once the first listing found it.
	 */
	reportAddedToStartTimeZero() {
		const now = Date.now();
		this.forEachWatcher(this.path, (w) => {
			if (w.startTime === 0) {
				/** @type {Watcher<DirectoryWatcherEvents>} */
				(w).emit("change", this.path, now, "scan (directory)", true, "add-dir");
			}
		});
	}

	/**
	 * What is known about the target, as the initial scan reports it to a
	 * watcher that attached with start time 0.
	 * @param {string} target the watched path
	 * @returns {[string | undefined, number, "add" | "add-dir"][]} the path (none for the target itself), mtime and kind of each known entry
	 */
	collectKnown(target) {
		if (target !== this.path) {
			const file = this.files.has(target)
				? target
				: this.getFileWithOtherCase(target);
			const entry = file === undefined ? undefined : this.files.get(file);
			// a known directory has a safe time
			const directory = this.directories.has(target)
				? target
				: entry === undefined
					? this.getDirectoryWithOtherCase(target)
					: undefined;
			const mtime = entry
				? entry.timestamp
				: directory === undefined
					? undefined
					: this.directorySafeTimes.get(directory);
			return mtime === undefined ? [] : [[undefined, mtime, "add"]];
		}
		/** @type {Map<string, Entry>} */
		const files = new Map();
		/** @type {string[]} */
		const directories = [];
		this.collectScanned(files, directories);
		/** @type {[string | undefined, number, "add" | "add-dir"][]} */
		const known = [];
		const now = Date.now();
		for (const directory of directories) {
			known.push([directory, now, "add-dir"]);
		}
		for (const [file, entry] of files) {
			known.push([file, entry.timestamp, "add"]);
		}
		return known;
	}

	/**
	 * @param {Set<DirectoryWatcher>} visited directory watchers already counted
	 * @param {number=} depth how many levels of subdirectories count
	 * @returns {number} the latest safe time or removal of this directory and, while nested watching, its subdirectories
	 */
	getSafeTime(visited, depth = Infinity) {
		visited.add(this);
		// a removal counts too, as polling leaves no other trace of it
		let safeTime = Math.max(this.lastWatchEvent, this.lastRemoval);
		for (const [file, entry] of this.files) {
			const fixed = fixupEntryAccuracy(this.files, file, entry);
			safeTime = Math.max(safeTime, fixed.safeTime);
		}
		for (const time of this.directorySafeTimes.values()) {
			safeTime = Math.max(safeTime, time);
		}
		if (this.nestedWatching && depth > 0) {
			for (const w of this.directories.values()) {
				if (typeof w === "boolean") continue;
				const { directoryWatcher } = w;
				if (visited.has(directoryWatcher)) continue;
				safeTime = Math.max(
					safeTime,
					directoryWatcher.getSafeTime(visited, depth - 1),
				);
			}
		}
		return safeTime;
	}

	/**
	 * @param {EventType} eventType event type
	 * @param {string=} filename filename
	 */
	onWatchEvent(eventType, filename) {
		if (this.closed) return;
		if (!filename) {
			// In some cases no filename is provided
			// This seem to happen on windows
			// So some event happened but we don't know which file is affected
			// We have to do a full scan of the directory
			this.doScan(false);
			return;
		}
		// names are kept in NFC on macOS, see doScan
		if (IS_OSX) filename = filename.normalize("NFC");

		const target = path.join(this.path, filename);
		if (this.ignored(target)) return;

		if (this._activeEvents.get(filename) === undefined) {
			if (isShared(this._activeEvents)) this._activeEvents = new Map();
			this._activeEvents.set(filename, false);
			const checkStats = () => {
				if (this.closed) return;
				this._activeEvents.set(filename, false);
				lstatWithRetry(target, this, (err, stats) => {
					if (this.closed) return;
					if (this._activeEvents.get(filename) === true) {
						setImmediate(checkStats);
						return;
					}
					this._activeEvents.delete(filename);
					if (err && this.reportPermissionError(err, "stats", target)) return;
					// ENOENT happens when the file/directory doesn't exist
					// EPERM happens when the containing directory doesn't exist
					// EBUSY happens when another process has the file locked (e.g.
					// Windows AV scanner). lstatWithRetry already retried before
					// giving up here.
					// EACCES / ENODEV / EINVAL-on-Windows happen for entries that
					// can never be stat'ed (protected system files like
					// `pagefile.sys`, unreadable mounts, unmounted devices; see
					// #187) and are treated as missing.
					if (err) {
						if (
							err.code !== "ENOENT" &&
							err.code !== "EPERM" &&
							err.code !== "EBUSY" &&
							err.code !== "EACCES" &&
							err.code !== "ENODEV" &&
							!(err.code === "EINVAL" && IS_WIN)
						) {
							this.onStatsError(err);
							// an error listener may have closed the watcher
							if (this.closed) return;
						} else if (filename === path.basename(this.path)) {
							// This may indicate that the directory itself was removed,
							// or replaced: the watcher of the old one emits nothing more
							if (!fs.existsSync(this.path)) {
								this.onDirectoryRemoved("stat failed");
							} else if (this.watcher) {
								this.restartWatcher();
							}
						}
					}
					beforeTimeInfoChange(this);
					this.lastWatchEvent = Date.now();
					if (!stats) {
						// On EBUSY we keep the tracked state: the file is likely still
						// there and a later event or scan will reconcile. Emitting a
						// remove here would make the watch appear to stop after a
						// transient lock (webpack/watchpack#223, #44).
						if (err && err.code === "EBUSY" && BUSY_RETRIES > 0) {
							return;
						}
						this.setMissing(target, false, eventType);
					} else {
						this.applyStats(target, stats, false, false, eventType, () => {});
					}
				});
			};
			// after the I/O phase rather than on the next tick, so further
			// events for the same name in this poll (Windows reports a write
			// as two changes) share one lstat
			setImmediate(checkStats);
		} else {
			this._activeEvents.set(filename, true);
		}
	}

	/**
	 * @param {unknown=} err error
	 */
	onWatcherError(err) {
		if (this.closed) return;
		if (err) {
			if (
				WATCHER_LIMIT_ERRORS.has(
					/** @type {string} */ (
						/** @type {NodeJS.ErrnoException} */ (err).code
					),
				)
			) {
				this.pollAfterWatcherLimit(err);
				return;
			}
			if (
				/** @type {NodeJS.ErrnoException} */
				(err).code !== "EPERM" &&
				/** @type {NodeJS.ErrnoException} */
				(err).code !== "ENOENT"
			) {
				this.reportError(err, "watcher");
				// an error listener may have closed the watcher
				if (this.closed) return;
			}
			this.onDirectoryRemoved(
				"watch error",
				/** @type {NodeJS.ErrnoException} */
				(err).code === "ENOENT",
			);
		}
	}

	/**
	 * Polls the directory, which still exists, when the OS cannot watch it.
	 * @param {unknown} err watcher limit error
	 */
	pollAfterWatcherLimit(err) {
		if (!watcherLimitReported) {
			watcherLimitReported = true;
			// eslint-disable-next-line no-console
			console.error(
				`Watchpack Error (watcher): ${err}\nWatchpack polls the directories it cannot watch. Raise the limit of the system (e.g. fs.inotify.max_user_watches on Linux) or set WATCHPACK_POLLING.`,
			);
		}
		if (this.watcher) this.watcher.close();
		this.polledWatching = WATCHER_LIMIT_POLL_INTERVAL;
		this.createWatcher();
		// a finishing initial scan starts the polling by itself
		if (!this.initialScan) this.doScan(false);
	}

	/**
	 * With `ignorePermissionErrors: false`, reports an error for an entry that
	 * cannot be read for lack of permission. The entry is handled as missing
	 * all the same. EPERM is not reported: Windows also gives it for a
	 * directory that was removed. An ignored entry is not watched, so its
	 * errors are not reported.
	 * @param {NodeJS.ErrnoException} err error
	 * @param {string} label label
	 * @param {string} itemPath the entry that cannot be read
	 * @returns {boolean} true when a listener closed this watcher
	 */
	reportPermissionError(err, label, itemPath) {
		if (!this.reportPermissionErrors) return this.closed;
		if (err.code === "EACCES" && !this.ignored(itemPath)) {
			if (this._permissionErrors === undefined) {
				this._permissionErrors = new Map();
			}
			this._permissionErrors.set(itemPath, err);
			this.reportError(err, label);
		} else {
			this.forgetPermissionError(itemPath);
		}
		return this.closed;
	}

	/**
	 * Forgets the permission error of an entry that can be read again, or is
	 * gone.
	 * @param {string} itemPath an entry
	 */
	forgetPermissionError(itemPath) {
		const errors = this._permissionErrors;
		if (errors === undefined || !errors.delete(itemPath)) return;
		if (errors.size === 0) this._permissionErrors = undefined;
	}

	/**
	 * Collects the permission errors kept for the entries of this directory
	 * and, while nested watching, of its subdirectories, as their errors reach
	 * the watchers of this directory too.
	 * @param {Set<NodeJS.ErrnoException>} errors the errors found
	 * @param {number} depth how many levels of subdirectories count
	 * @param {Set<DirectoryWatcher>} visited directory watchers already counted
	 */
	collectPermissionErrors(errors, depth, visited) {
		visited.add(this);
		if (this._permissionErrors !== undefined) {
			for (const err of this._permissionErrors.values()) errors.add(err);
		}
		if (!this.nestedWatching || depth <= 0) return;
		for (const w of this.directories.values()) {
			if (typeof w === "boolean") continue;
			const { directoryWatcher } = w;
			if (visited.has(directoryWatcher)) continue;
			directoryWatcher.collectPermissionErrors(errors, depth - 1, visited);
		}
	}

	/**
	 * Passes the permission errors reported before a watcher attached to it,
	 * as the scan that found them does not report them again: for the watched
	 * entry, or for a watcher of this directory, for every entry in it and in
	 * the subdirectories it watches.
	 * @param {AnyWatcher} watcher a watcher that attached now
	 */
	replayPermissionErrors(watcher) {
		const target = watcher.path;
		/** @type {Set<NodeJS.ErrnoException>} */
		const replayed = new Set();
		if (target === this.path) {
			this.collectPermissionErrors(replayed, watcher.depth, new Set());
		} else if (this._permissionErrors !== undefined) {
			// watchers match entries without case, as their events do
			const key = withoutCase(target);
			for (const [itemPath, err] of this._permissionErrors) {
				if (withoutCase(itemPath) === key) replayed.add(err);
			}
		}
		if (replayed.size === 0) return;
		process.nextTick(() => {
			for (const err of replayed) {
				if (this.closed || watcher.closed) return;
				// each Watchpack instance gets an error once, see `_onError`
				passErrorToOwner(watcher, err, new Set(), watcher.seq);
			}
		});
	}

	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	onStatsError(err) {
		if (err) this.reportError(err, "stats");
	}

	/**
	 * Passes an error to the `error` listeners of the Watchpack instances that
	 * use this directory, or logs it when none listens.
	 * @param {unknown} err error
	 * @param {string} label what failed, for the log
	 */
	reportError(err, label) {
		if (!this.onError(err, new Set(), watcherSeq)) {
			// eslint-disable-next-line no-console
			console.error(`Watchpack Error (${label}): ${err}`);
		}
	}

	/**
	 * Passes an error to the owners of the watchers of this directory: the
	 * Watchpack subscriptions, and the directory watchers that watch this one
	 * as nested directory or symlink target.
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen directory watchers and Watchpack instances already reached, so each gets an error once
	 * @param {number} last seq of the last watcher created when the error happened: watchers created later, e.g. by a listener, do not get it
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err, seen, last) {
		if (seen.has(this)) return false;
		seen.add(this);
		let handled = false;
		for (const watchers of this.watchers.values()) {
			if (watchers instanceof Set) {
				for (const watcher of watchers) {
					if (passErrorToOwner(watcher, err, seen, last)) handled = true;
				}
			} else if (passErrorToOwner(watchers, err, seen, last)) {
				handled = true;
			}
		}
		return handled;
	}

	/**
	 * Calls back once the initial scan of this directory, the discovery of the
	 * symlinks it follows, and the same for the nested directories watched at
	 * that point, are done (or the watcher closed).
	 * @param {() => void} callback callback
	 */
	whenReady(callback) {
		if (!this.closed && (this.initialScan || this._pendingSymlinks > 0)) {
			if (this._readyCallbacks === undefined) this._readyCallbacks = [];
			this._readyCallbacks.push(() => this.whenReady(callback));
			return;
		}
		if (this.closed || !this.nestedWatching) {
			callback();
			return;
		}
		/** @type {DirectoryWatcher[]} */
		const nested = [];
		for (const w of this.directories.values()) {
			if (typeof w !== "boolean") nested.push(w.directoryWatcher);
		}
		let pending = nested.length + 1;
		let finished = false;
		// nested watchers can outlive this one, when others watch them too
		const finish = () => {
			if (finished) return;
			finished = true;
			if (this._pendingReady !== undefined) this._pendingReady.delete(finish);
			callback();
		};
		const done = () => {
			if (--pending !== 0) return;
			// a nested watcher closed by `close()` of this one: leave it to the
			// end of `close()`, after "closed", so the callback can watch again
			if (this.closed && this._pendingReady !== undefined) return;
			if (!this.closed && this.nestedChanged(nested)) {
				// e.g. a symlink retargeted meanwhile: closing the watcher of its
				// old target ended the wait for it, the new target is not scanned
				finished = true;
				if (this._pendingReady !== undefined) {
					this._pendingReady.delete(finish);
				}
				this.whenReady(callback);
				return;
			}
			finish();
		};
		if (this._pendingReady === undefined) this._pendingReady = new Set();
		this._pendingReady.add(finish);
		for (const directoryWatcher of nested) directoryWatcher.whenReady(done);
		done();
	}

	/**
	 * @param {DirectoryWatcher[]} nested the nested watchers waited for
	 * @returns {boolean} true when the wait for them may not be enough anymore: symlinks to resolve, or nested watchers not waited for
	 */
	nestedChanged(nested) {
		if (this.initialScan || this._pendingSymlinks > 0) return true;
		const waited = new Set(nested);
		for (const w of this.directories.values()) {
			if (typeof w !== "boolean" && !waited.has(w.directoryWatcher)) {
				return true;
			}
		}
		return false;
	}

	flushReadyCallbacks() {
		const callbacks = this._readyCallbacks;
		if (
			callbacks === undefined ||
			(!this.closed && (this.initialScan || this._pendingSymlinks > 0))
		) {
			return;
		}
		this._readyCallbacks = undefined;
		for (const callback of callbacks) callback();
	}

	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	onScanError(err) {
		this.logScanError(err);
		this.onScanFinished();
	}

	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	logScanError(err) {
		if (err) this.reportError(err, "initial scan");
	}

	onScanFinished() {
		if (this.timeout) clearTimeout(this.timeout);
		this.timeout = undefined;
		// e.g. closed by an error listener during the scan
		if (this.closed) return;
		if (this.polledWatching) {
			this.timeout = setTimeout(() => {
				if (this.closed) return;
				this.doScan(false);
			}, this.polledWatching);
			if (!this.persistent) this.timeout.unref();
		}
	}

	/**
	 * @param {string} reason a reason
	 * @param {boolean=} gone false when the directory may still be there, e.g. but unreadable
	 */
	onDirectoryRemoved(reason, gone = true) {
		// an unreadable directory keeps its own error until it can be listed
		const own =
			gone || this._permissionErrors === undefined
				? undefined
				: this._permissionErrors.get(this.path);
		this._permissionErrors =
			own === undefined ? undefined : new Map([[this.path, own]]);
		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}
		beforeTimeInfoChange(this);
		this.exists = false;
		this._removals++;
		this.watchInParentDirectory(1, gone);
		const type = /** @type {EventType} */ (`directory-removed (${reason})`);
		for (const directory of this.directories.keys()) {
			this.setMissing(directory, false, type);
			if (this.closed) return;
		}
		for (const file of this.files.keys()) {
			this.setMissing(file, false, type);
			if (this.closed) return;
		}
		// the initial scan reports a missing directory as "initial-missing"
		if (!this.initialScan && !this.removalReported) {
			this.removalReported = true;
			this.forEachWatcher(this.path, (w) => w.emit("remove", type));
		}
	}

	/**
	 * Watches the directory anew, e.g. after it was replaced by another one.
	 */
	restartWatcher() {
		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}
		this.createWatcher();
		this.doScan(false);
	}

	/**
	 * Creates the watcher once the parent directory reports this path.
	 * @param {number} mtime mtime
	 * @param {EventType} type type
	 */
	retryWatcher(mtime, type) {
		if (this.watcher || this.retryTimeout) return;
		const kind = getPathKind(this.path);
		// gone again: wait for the parent directory to report it. It is
		// missing now, so only a later change is news: a parent directory that
		// still lists the path would report it at once again, in a loop.
		if (kind === "missing") {
			this.watchInParentDirectory(Date.now(), true);
			return;
		}
		// not a directory yet: retrying at once would loop (#342)
		if (kind === "other") {
			this.retryTimeout = setTimeout(() => {
				this.retryTimeout = undefined;
				if (!this.closed) this.retryWatcher(mtime, type);
			}, NOT_A_DIRECTORY_RETRY_DELAY);
			if (!this.persistent) this.retryTimeout.unref();
			return;
		}
		beforeTimeInfoChange(this);
		this.exists = true;
		this.removalReported = false;
		this.createWatcher();
		this.doScan(false);

		// directory was created so we emit an event
		this.forEachWatcher(this.path, (w) =>
			w.emit("change", this.path, mtime, type, false, "add-dir"),
		);
	}

	/**
	 * @param {number=} startTime start time of the watcher in the parent directory
	 * @param {boolean=} gone true when the directory was found missing
	 */
	watchInParentDirectory(startTime = 1, gone = false) {
		if (!this.parentWatcher) {
			const parentDir = path.dirname(this.path);
			// avoid watching in the root directory
			// removing directories in the root directory is not supported
			// (a relative path like `src` has the current directory as parent)
			if (parentDir === this.path || path.parse(parentDir).root === parentDir) {
				return;
			}

			const parentWatcher =
				/** @type {Watcher<FileWatcherEvents>} */
				(this.watcherManager.watchFile(this.path, startTime));
			this.parentWatcher = parentWatcher;
			// errors of the parent directory, e.g. that it cannot be read, and of
			// this path reach the watchers of this one; errors of its other entries
			// do not. The parent watcher names both with native separators
			const target = parentWatcher.path;
			const targetDir = parentWatcher.directoryWatcher.path;
			parentWatcher.owner = /** @type {ErrorOwner} */ ({
				onError: (err, seen, last) => {
					const errPath = /** @type {NodeJS.ErrnoException} */ (err).path;
					if (
						typeof errPath === "string" &&
						errPath !== targetDir &&
						errPath !== target &&
						!errPath.startsWith(target + path.sep)
					) {
						return false;
					}
					return this.onError(err, seen, last);
				},
			});
			/** @type {Watcher<FileWatcherEvents>} */
			(this.parentWatcher).on("change", (mtime, type) => {
				if (this.closed) return;

				// On non-osx platforms we don't need this watcher to detect
				// directory removal, as an EPERM error indicates that
				if ((!IS_OSX || this.polledWatching) && this.parentWatcher) {
					this.parentWatcher.close();
					this.parentWatcher = null;
				}
				this.retryWatcher(mtime, type);
			});
			/** @type {Watcher<FileWatcherEvents>} */
			(this.parentWatcher).on("remove", () => {
				this.onDirectoryRemoved("parent directory removed");
			});
		}
		// also when it watched already, it may have missed the removal
		if (gone && this.parentWatcher) this.checkParentDirectory();
	}

	/**
	 * The parent directory reports this path only when it changes there: one
	 * that missed the removal still lists it, and reports nothing when it is
	 * created again.
	 */
	checkParentDirectory() {
		// the parent names this directory with native separators
		const { directoryWatcher: parent, path: target } =
			/** @type {Watcher<FileWatcherEvents>} */ (this.parentWatcher);
		if (
			parent.initialScan ||
			(!parent.directories.has(target) && !parent.files.has(target))
		) {
			return;
		}
		process.nextTick(() => {
			if (this.closed || this.watcher || !this.parentWatcher) return;
			const kind = getPathKind(this.path);
			if (kind === "directory") {
				// created again already
				this.retryWatcher(Date.now(), "watch (directory created again)");
			} else if (kind === "missing" && !parent.closed) {
				// let the parent directory notice the removal
				parent.doScan(false);
			}
		});
	}

	/**
	 * @param {boolean} initial true when initial, otherwise false
	 */
	doScan(initial) {
		if (this.scanning) {
			if (this.scanAgain) {
				if (!initial) this.scanAgainInitial = false;
			} else {
				this.scanAgain = true;
				this.scanAgainInitial = initial;
			}
			return;
		}
		this.scanning = true;
		if (this.timeout) {
			clearTimeout(this.timeout);
			this.timeout = undefined;
		}
		process.nextTick(() => {
			if (this.closed) return;
			const removals = this._removals;
			fs.readdir(this.path, (err, items) => {
				if (this.closed) return;
				if (err) {
					// Mirror the lstat error handling below: treat permission /
					// invalid-argument / no-device errors on the directory itself
					// as removed rather than logging "Watchpack Error (initial
					// scan)". These surface for unreadable mounts (WSL `/mnt/c`,
					// fuse mounts), unmounted devices (`/efi`), and libuv's
					// post-Node 22.17 `EINVAL` on protected Windows paths
					// (see #187).
					if (
						err.code === "ENOENT" ||
						// a file where the directory should be, e.g. `src/foo` for a
						// missing `src/foo/index.js` that a resolver tried (#226)
						err.code === "ENOTDIR" ||
						err.code === "EPERM" ||
						err.code === "EACCES" ||
						err.code === "ENODEV" ||
						(err.code === "EINVAL" && IS_WIN)
					) {
						if (this.reportPermissionError(err, "initial scan", this.path)) {
							return;
						}
						this.onDirectoryRemoved(
							"scan readdir failed",
							err.code === "ENOENT" || err.code === "ENOTDIR",
						);
					} else {
						this.onScanError(err);
					}
					if (this.initialScan) beforeTimeInfoChange(this);
					this.initialScan = false;
					if (initial) {
						this.initialScanFinished = Date.now();
						// only the watchers there were, while they are open
						const last = watcherSeq;
						for (const watchers of this.watchers.values()) {
							for (const watcher of watchersOf(watchers)) {
								if (this.closed) return;
								if (watcher.seq > last || watcher.closed) continue;
								if (watcher.checkStartTime(this.initialScanFinished, false)) {
									watcher.emit(
										"initial-missing",
										"scan (parent directory missing in initial scan)",
									);
								}
							}
						}
					}
					this.scanning = false;
					if (this.scanAgain) {
						this.scanAgain = false;
						this.doScan(this.scanAgainInitial);
					}
					this.flushReadyCallbacks();
					return;
				}
				// a removal noticed meanwhile is newer than this listing
				if (this._removals === removals) {
					if (!this.exists) beforeTimeInfoChange(this);
					this.exists = true;
					this.removalReported = false;
				}
				if (!this._listed) {
					this._listed = true;
					// before what is in it, as chokidar reports a watched directory
					if (initial) this.reportAddedToStartTimeZero();
					if (this.closed) return;
				}
				// macOS may give names in NFD, while paths to watch are in NFC; it
				// finds a file by either. Other systems keep the bytes of a name,
				// and find a file only by them.
				// `readdir` gives bare names, so joining the normalized directory
				// once and appending each name gives what `path.join` would,
				// without normalizing every path (costly on Windows)
				const prefix = path.join(this.path, "_").slice(0, -1);
				// `join` gives a flat string, while `+` gives one that refers to
				// both parts and is flattened anyway when the path is lowercased,
				// keeping the parts and the flat copy alive: 32 bytes more a path
				const itemPaths = new Set(
					items.map((item) =>
						[prefix, IS_OSX ? item.normalize("NFC") : item].join(""),
					),
				);
				// the directory can be read now, and what is gone has no error
				if (this._permissionErrors !== undefined) {
					for (const itemPath of this._permissionErrors.keys()) {
						if (!itemPaths.has(itemPath)) this.forgetPermissionError(itemPath);
					}
				}
				for (const file of this.files.keys()) {
					if (!itemPaths.has(file)) {
						this.setMissing(file, initial, "scan (missing)");
					}
				}
				for (const directory of this.directories.keys()) {
					if (!itemPaths.has(directory)) {
						this.setMissing(directory, initial, "scan (missing)");
					}
				}
				if (this.closed) return;
				if (this.scanAgain) {
					// Early repeat of scan
					this.scanAgain = false;
					this.scanning = false;
					this.doScan(initial);
					return;
				}
				const itemFinished = needCalls(itemPaths.size + 1, () => {
					if (this.closed) return;
					if (this.initialScan) beforeTimeInfoChange(this);
					this.initialScan = false;
					this.initialScanRemoved = null;
					// a later scan only shows what is missing still, not since when:
					// for a removal after this one, see `removedTimes`
					const finished = Date.now();
					if (initial) this.initialScanFinished = finished;
					if (this._followSymlinksAfterScan) {
						this._followSymlinksAfterScan = false;
						if (this.nestedWatching) this.followKnownSymlinks();
					}
					if (initial) {
						const missingWatchers = new Map(this.watchers);
						missingWatchers.delete(this.pathKey);
						for (const item of itemPaths) {
							missingWatchers.delete(withoutCase(item));
						}
						const last = watcherSeq;
						for (const watchers of missingWatchers.values()) {
							for (const watcher of watchersOf(watchers)) {
								if (this.closed) return;
								if (watcher.seq > last || watcher.closed) continue;
								// A newer event can cache a path absent from the listing.
								// Watchers attached after ENOENT get their own notification.
								if (
									this.files.has(watcher.path) ||
									this.directories.has(watcher.path) ||
									watcher.initialMissingOnAttach
								) {
									continue;
								}
								if (watcher.checkStartTime(finished, false)) {
									watcher.emit(
										"initial-missing",
										"scan (missing in initial scan)",
									);
								}
							}
						}
					}
					this.scanning = false;
					if (this.scanAgain) {
						this.scanAgain = false;
						this.doScan(this.scanAgainInitial);
					} else {
						this.onScanFinished();
					}
					this.flushReadyCallbacks();
				});
				/**
				 * @param {string} itemPath item path
				 * @param {NodeJS.ErrnoException | null} err2 lstat error
				 * @param {import("fs").Stats=} stats stats
				 */
				const onItemStats = (itemPath, err2, stats) => {
					if (this.closed) return;
					if (err2) {
						if (this.reportPermissionError(err2, "initial scan", itemPath)) {
							return;
						}
						if (
							err2.code === "ENOENT" ||
							err2.code === "EPERM" ||
							err2.code === "EACCES" ||
							err2.code === "EBUSY" ||
							err2.code === "ENODEV" ||
							// TODO https://github.com/libuv/libuv/pull/4566
							(err2.code === "EINVAL" && IS_WIN)
						) {
							// readdir saw the entry but we can't stat it due to a
							// transient lock — keep the previously-known entry instead
							// of incorrectly flagging it as missing.
							if (!(
								err2.code === "EBUSY" &&
								BUSY_RETRIES > 0 &&
								this.files.has(itemPath)
							)) {
								// A file that vanished after readdir has no cached entry to
								// remove. Let the initial-missing check report it instead.
								if (
									initial &&
									err2.code === "ENOENT" &&
									!this.files.has(itemPath) &&
									!this.directories.has(itemPath)
								) {
									itemPaths.delete(itemPath);
								}
								this.setMissing(itemPath, initial, `scan (${err2.code})`);
							}
						} else {
							// one entry that cannot be stat'ed does not end the scan
							this.logScanError(err2);
						}
						itemFinished();
						return;
					}
					this.applyStats(
						itemPath,
						/** @type {import("fs").Stats} */ (stats),
						initial,
						true,
						"scan (file)",
						itemFinished,
					);
				};
				// Stat the entries synchronously: an async lstat goes through the
				// libuv threadpool, which costs several times the stat itself.
				// The scan yields to the event loop when the time slice is used
				// up, and goes async when a stat is slow. EBUSY falls back to the
				// async retry.
				const itemList = [...itemPaths];
				let next = 0;
				let slow = false;
				const statItems = () => {
					if (this.closed) return;
					while (next < itemList.length) {
						if (slow) {
							for (; next < itemList.length; next++) {
								const itemPath = itemList[next];
								lstatWithRetry(itemPath, this, (err3, stats3) =>
									onItemStats(itemPath, err3, stats3),
								);
							}
							break;
						}
						if (scanSliceExpired()) {
							setImmediate(statItems);
							return;
						}
						const itemPath = itemList[next++];
						/** @type {import("fs").Stats | undefined} */
						let stats;
						/** @type {NodeJS.ErrnoException | null} */
						let err2 = null;
						const start = performance.now();
						try {
							stats = fs.lstatSync(itemPath);
						} catch (err) {
							err2 = /** @type {NodeJS.ErrnoException} */ (err);
						}
						if (performance.now() - start >= SLOW_STAT_MS) slow = true;
						if (err2 && err2.code === "EBUSY" && BUSY_RETRIES > 0) {
							lstatWithRetry(itemPath, this, (err3, stats3) =>
								onItemStats(itemPath, err3, stats3),
							);
						} else {
							onItemStats(itemPath, err2, stats);
						}
						if (this.closed) return;
					}
					itemFinished();
				};
				statItems();
			});
		});
	}

	/**
	 * @returns {Record<string, number>} times
	 */
	getTimes() {
		const obj = Object.create(null);
		let safeTime = this.lastWatchEvent;
		for (const [file, entry] of this.files) {
			const fixed = fixupEntryAccuracy(this.files, file, entry);
			safeTime = Math.max(safeTime, fixed.safeTime);
			obj[file] = Math.max(fixed.safeTime, fixed.timestamp);
		}
		if (this.nestedWatching) {
			for (const w of this.directories.values()) {
				// below the depth
				if (typeof w === "boolean") continue;
				const times =
					/** @type {Watcher<DirectoryWatcherEvents>} */
					(w).directoryWatcher.getTimes();
				for (const file of Object.keys(times)) {
					const time = times[file];
					safeTime = Math.max(safeTime, time);
					obj[file] = time;
				}
			}
			obj[this.path] = safeTime;
		}
		if (!this.initialScan) {
			for (const watchers of this.watchers.values()) {
				for (const watcher of watchersOf(watchers)) {
					const { path, givenPath } = watcher;
					if (!Object.prototype.hasOwnProperty.call(obj, path)) {
						obj[path] = null;
					}
					if (givenPath !== path) obj[givenPath] = obj[path];
				}
			}
		}
		return obj;
	}

	/**
	 * The directory watchers `collectTimeInfoEntries` collects with this one.
	 * @returns {DirectoryWatcher[]} the nested directory watchers, in order
	 */
	getNestedTimeInfoWatchers() {
		/** @type {DirectoryWatcher[]} */
		const nested = [];
		if (!this.nestedWatching) return nested;
		for (const w of this.directories.values()) {
			// below the depth
			if (typeof w === "boolean") continue;
			nested.push(
				/** @type {Watcher<DirectoryWatcherEvents>} */ (w).directoryWatcher,
			);
		}
		return nested;
	}

	/**
	 * Whether a watcher was given its path in another spelling, e.g. with
	 * other separators: then any watcher may set the entry of a key.
	 * @returns {boolean} whether one was
	 */
	hasWatcherWithGivenPath() {
		for (const watchers of this.watchers.values()) {
			for (const watcher of watchersOf(watchers)) {
				if (watcher.givenPath !== watcher.path) return true;
			}
		}
		return false;
	}

	/**
	 * Does to one file key what `collectTimeInfoEntries` does to it, before
	 * the nested directory watchers or, with `after`, after them.
	 * @param {string} key a file path
	 * @param {boolean} after whether it is the part after the nested ones
	 * @param {TimeInfoEntryState} state the entry of the key so far, updated
	 * @param {Watcher<FileWatcherEvents> | undefined} stopWatcher the watcher to stop after
	 * @param {(key: string, watcher: Watcher<FileWatcherEvents>) => TimeInfoEntry | undefined} resolve the entry of another key just after the given watcher
	 * @param {boolean} givenPaths whether `hasWatcherWithGivenPath` is true
	 * @returns {boolean} whether it stopped at `stopWatcher`
	 */
	collectTimeInfoEntry(key, after, state, stopWatcher, resolve, givenPaths) {
		/**
		 * @param {TimeInfoEntry | undefined} value value
		 */
		const set = (value) => {
			state.has = true;
			state.value = value;
		};
		if (!after) {
			const entry = this.files.get(key);
			if (entry !== undefined) {
				set(fixupEntryAccuracy(this.files, key, entry));
			}
			if (this.nestedWatching) return false;
			if (this.directories.has(key)) set(EXISTANCE_ONLY_TIME_ENTRY);
			if (key === this.path && !state.has) {
				set(this.exists ? EXISTANCE_ONLY_TIME_ENTRY : null);
			}
			return false;
		}
		if (this.nestedWatching && key === this.path) {
			if (this.exists) set(EXISTANCE_ONLY_TIME_ENTRY);
			else if (!state.has) set(null);
		}
		if (this.initialScan) return false;
		// without other spellings only the watchers of the key can set it
		const own = givenPaths ? undefined : this.watchers.get(withoutCase(key));
		if (!givenPaths && own === undefined) return false;
		for (const watchers of own === undefined ? this.watchers.values() : [own]) {
			for (const watcher of watchersOf(watchers)) {
				const { path, givenPath } = watcher;
				if (path === key && !state.has) {
					const file = this.getFileWithOtherCase(path);
					const entry = file !== undefined && this.files.get(file);
					// eager collection corrected each file entry before this
					set(
						entry
							? fixupEntryAccuracy(
									this.files,
									/** @type {string} */ (file),
									entry,
								)
							: null,
					);
				}
				if (watcher === stopWatcher) return true;
				if (givenPath !== key || givenPath === path) continue;
				const givenEntry = state.has ? state.value : undefined;
				if (
					this.files.has(path) ||
					!givenEntry ||
					(this.directories.has(path) && "timestamp" in givenEntry)
				) {
					set(
						resolve(path, /** @type {Watcher<FileWatcherEvents>} */ (watcher)),
					);
				}
			}
		}
		return false;
	}

	/**
	 * @param {TimeInfoEntries} fileTimestamps file timestamps
	 * @param {TimeInfoEntries} directoryTimestamps directory timestamps
	 * @returns {number} safe time
	 */
	collectTimeInfoEntries(fileTimestamps, directoryTimestamps) {
		let safeTime = this.lastWatchEvent;
		for (const [file, entry] of this.files) {
			const fixed = fixupEntryAccuracy(this.files, file, entry);
			safeTime = Math.max(safeTime, fixed.safeTime);
			fileTimestamps.set(file, fixed);
		}
		if (this.nestedWatching) {
			for (const w of this.directories.values()) {
				// below the depth
				if (typeof w === "boolean") continue;
				safeTime = Math.max(
					safeTime,
					/** @type {Watcher<DirectoryWatcherEvents>} */
					(w).directoryWatcher.collectTimeInfoEntries(
						fileTimestamps,
						directoryTimestamps,
					),
				);
			}
			if (this.exists) {
				fileTimestamps.set(this.path, EXISTANCE_ONLY_TIME_ENTRY);
				directoryTimestamps.set(this.path, {
					safeTime,
				});
			} else {
				// the parent directory may know a file there now
				if (!fileTimestamps.has(this.path)) {
					fileTimestamps.set(this.path, null);
				}
				directoryTimestamps.set(this.path, null);
			}
		} else {
			for (const dir of this.directories.keys()) {
				// No additional info about this directory
				// but maybe another DirectoryWatcher has info
				fileTimestamps.set(dir, EXISTANCE_ONLY_TIME_ENTRY);
				if (!directoryTimestamps.has(dir)) {
					directoryTimestamps.set(dir, EXISTANCE_ONLY_TIME_ENTRY);
				}
			}
			if (!this.exists) {
				// the parent directory may know a file there now
				if (!fileTimestamps.has(this.path)) {
					fileTimestamps.set(this.path, null);
				}
				directoryTimestamps.set(this.path, null);
			} else {
				// only existence is known here; a directory watcher that watches
				// this directory nested may have given its safe time already
				if (!fileTimestamps.has(this.path)) {
					fileTimestamps.set(this.path, EXISTANCE_ONLY_TIME_ENTRY);
				}
				if (!directoryTimestamps.has(this.path)) {
					directoryTimestamps.set(this.path, EXISTANCE_ONLY_TIME_ENTRY);
				}
			}
		}
		if (!this.initialScan) {
			for (const watchers of this.watchers.values()) {
				for (const watcher of watchersOf(watchers)) {
					const { path, givenPath } = watcher;
					if (!fileTimestamps.has(path)) {
						// on a case-insensitive file system a path with other casing
						// is the same file and must change with it
						const file = this.getFileWithOtherCase(path);
						fileTimestamps.set(
							path,
							(file !== undefined && this.files.get(file)) || null,
						);
					}
					// a directory watcher of the given path may know more about it,
					// unless it is the old entry of a file that is a directory now
					const givenEntry = fileTimestamps.get(givenPath);
					if (
						givenPath !== path &&
						(this.files.has(path) ||
							!givenEntry ||
							(this.directories.has(path) && "timestamp" in givenEntry))
					) {
						fileTimestamps.set(
							givenPath,
							/** @type {Entry | ExistenceOnlyTimeEntry | null} */
							(fileTimestamps.get(path)),
						);
					}
				}
			}
		}
		return safeTime;
	}

	/**
	 * Sets a known directory, counting its lowercased name when it is new.
	 * @param {string} directoryPath directory path
	 * @param {Watcher<DirectoryWatcherEvents> | boolean} value its nested watcher, or true
	 */
	setDirectoryEntry(directoryPath, value) {
		beforeTimeInfoChange(this);
		if (!this.directories.has(directoryPath)) {
			const key = withoutCase(directoryPath);
			if (isShared(this.directoriesWithoutCase)) {
				this.directoriesWithoutCase = new Map();
			}
			this.directoriesWithoutCase.set(
				key,
				(this.directoriesWithoutCase.get(key) || 0) + 1,
			);
		}
		this.directories.set(directoryPath, value);
	}

	/**
	 * Forgets a known directory and the count of its lowercased name.
	 * @param {string} directoryPath directory path
	 */
	deleteDirectoryEntry(directoryPath) {
		if (!this.directories.has(directoryPath)) return;
		beforeTimeInfoChange(this);
		this.directories.delete(directoryPath);
		const key = withoutCase(directoryPath);
		const count = (this.directoriesWithoutCase.get(key) || 0) - 1;
		if (count <= 0) {
			this.directoriesWithoutCase.delete(key);
		} else {
			this.directoriesWithoutCase.set(key, count);
		}
	}

	/**
	 * @param {string} target a watched path that is not in `files`
	 * @returns {string | undefined} the file it names on a case-insensitive file system
	 */
	getFileWithOtherCase(target) {
		if (this.caseInsensitive === false) return;
		const key = withoutCase(target);
		if (!this.filesWithoutCase.has(key)) return;
		let file;
		for (const item of this.files.keys()) {
			if (withoutCase(item) === key) {
				file = item;
				break;
			}
		}
		if (file === undefined) return;
		return this.isSameEntry(target, file) ? file : undefined;
	}

	/**
	 * @param {string} target a watched path that is not in `directories`
	 * @returns {string | undefined} the directory it names on a case-insensitive file system
	 */
	getDirectoryWithOtherCase(target) {
		if (this.caseInsensitive === false) return;
		const key = withoutCase(target);
		if (!this.directoriesWithoutCase.has(key)) return;
		for (const item of this.directories.keys()) {
			if (withoutCase(item) === key) {
				return this.isSameEntry(target, item) ? item : undefined;
			}
		}
	}

	/**
	 * Whether a name in other casing is the known entry, as it is on a
	 * case-insensitive file system; finds that out once when unknown.
	 * @param {string} target a watched path
	 * @param {string} known a known entry whose name differs only in case
	 * @returns {boolean} true when both name the same entry
	 */
	isSameEntry(target, known) {
		if (this.caseInsensitive === undefined) {
			let knownStats;
			try {
				knownStats = fs.lstatSync(known);
			} catch (_err) {
				// changed meanwhile, the next scan updates what is known
				return false;
			}
			try {
				const targetStats = fs.lstatSync(target);
				this.caseInsensitive =
					targetStats.ino === knownStats.ino &&
					targetStats.dev === knownStats.dev;
			} catch (err) {
				// only a missing name proves case matters; EBUSY and the like
				// leave it to the next collection
				if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") {
					return false;
				}
				// an entry removed meanwhile says nothing about the file system
				if (!fs.existsSync(known)) return false;
				this.caseInsensitive = false;
			}
		}
		return this.caseInsensitive === true;
	}

	close() {
		if (this.closed) return;
		beforeTimeInfoChange(this);
		this.closed = true;
		this.initialScan = false;
		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}
		// clear the maps first: closing a watcher can close other directory
		// watchers, which may come back here
		const watchers = [];
		if (this.nestedWatching) {
			for (const w of this.directories.values()) {
				if (typeof w !== "boolean") watchers.push(w);
			}
			this.directories.clear();
			this.directoriesWithoutCase.clear();
		}
		for (const w of this._symlinkTargetWatchers.values()) watchers.push(w);
		this._symlinkTargetWatchers.clear();
		const followed = this._followedSymlinkDirs;
		if (followed !== undefined) {
			this._followedSymlinkDirs = undefined;
			for (const [itemPath, realPath] of followed) {
				this.releaseSymlinkTarget(realPath, itemPath);
			}
		}
		// links of this directory that waited for a target wait no more
		this.leaveSymlinkWaiting();
		for (const w of watchers) w.close();
		if (this.parentWatcher) {
			this.parentWatcher.close();
			this.parentWatcher = null;
		}
		if (this.retryTimeout) {
			clearTimeout(this.retryTimeout);
			this.retryTimeout = undefined;
		}
		this.emit("closed");
		// last: a callback may watch the directory again, which must get a new
		// directory watcher, not this one, which the manager has dropped now
		this.flushReadyCallbacks();
		if (this._pendingReady !== undefined) {
			const pendingReady = this._pendingReady;
			this._pendingReady = undefined;
			for (const finish of pendingReady) finish();
		}
	}
}

/**
 * @template {EventMap} T
 * @typedef {Watcher<T>} WatcherInstance
 */

DirectoryWatcher.EXISTANCE_ONLY_TIME_ENTRY = EXISTANCE_ONLY_TIME_ENTRY;
DirectoryWatcher.Watcher = Watcher;

// The assignments above give TypeScript the types; the `module.exports.*`
// ones below let Node detect the named exports for ESM `import { Watcher }`.
// @ts-expect-error TypeScript 7 rejects `export =` next to named exports
module.exports = DirectoryWatcher;
module.exports.EXISTANCE_ONLY_TIME_ENTRY = EXISTANCE_ONLY_TIME_ENTRY;
module.exports.Watcher = Watcher;
