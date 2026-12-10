declare namespace _exports {
	export {
		WatcherManager,
		DirectoryWatcher,
		DirectoryWatcherEvents,
		FileWatcherEvents,
		ChangeKind,
		FileChangeKind,
		EventMap,
		Watcher,
		IgnoredFunction,
		Ignored,
		WatcherOptions,
		WatchOptions,
		NormalizedWatchOptions,
		EventType,
		Entry,
		OnlySafeTimeEntry,
		ExistenceOnlyTimeEntry,
		TimeInfoEntries,
		Changes,
		Removals,
		Aggregated,
		WatchMethodOptions,
		Times,
		PathKind,
		WatchPathsOptions,
		WatchpackEvents,
		WatchpackExports,
	};
}
declare const _exports: WatchpackExports;
export = _exports;
type WatcherManager = import("./getWatcherManager").WatcherManager;
type DirectoryWatcher = import("./DirectoryWatcher");
type DirectoryWatcherEvents =
	import("./DirectoryWatcher").DirectoryWatcherEvents;
type FileWatcherEvents = import("./DirectoryWatcher").FileWatcherEvents;
type ChangeKind = import("./DirectoryWatcher").ChangeKind;
type FileChangeKind = import("./DirectoryWatcher").FileChangeKind;
type EventMap = Record<string, (...args: any[]) => any>;
type Watcher<T extends EventMap> = import("./DirectoryWatcher").Watcher<T>;
type IgnoredFunction = (item: string) => boolean;
type Ignored = (string | RegExp)[] | RegExp | string | IgnoredFunction;
type WatcherOptions = {
	/**
	 * true when need to resolve symlinks and watch symlink and real file, otherwise false
	 */
	followSymlinks?: boolean | undefined;
	/**
	 * ignore some files from watching (glob pattern or regexp)
	 */
	ignored?: Ignored | undefined;
	/**
	 * true when need to enable polling mode for watching, otherwise false
	 */
	poll?: (number | boolean) | undefined;
};
type WatchOptions = WatcherOptions & {
	aggregateTimeout?: number;
};
type NormalizedWatchOptions = {
	/**
	 * true when need to resolve symlinks and watch symlink and real file, otherwise false
	 */
	followSymlinks: boolean;
	/**
	 * ignore some files from watching (glob pattern or regexp)
	 */
	ignored: IgnoredFunction;
	/**
	 * true when need to enable polling mode for watching, otherwise false
	 */
	poll?: (number | boolean) | undefined;
};
type EventType =
	| `scan (${string})`
	| "change"
	| "rename"
	| `watch ${string}`
	| `directory-removed ${string}`;
type Entry = {
	safeTime: number;
	timestamp: number;
	accuracy: number;
};
type OnlySafeTimeEntry = {
	safeTime: number;
};
type ExistenceOnlyTimeEntry = {};
type TimeInfoEntries = Map<
	string,
	Entry | OnlySafeTimeEntry | ExistenceOnlyTimeEntry | null
>;
type Changes = Set<string>;
type Removals = Set<string>;
type Aggregated = {
	changes: Changes;
	removals: Removals;
};
type WatchMethodOptions = {
	files?: Iterable<string>;
	directories?: Iterable<string>;
	missing?: Iterable<string>;
	startTime?: number;
};
type Times = Record<string, number>;
type PathKind = "file" | "directory" | "missing";
type WatchPathsOptions = {
	startTime?: number;
};
type WatchpackEvents = {
	/**
	 * change event, `kind` tells what happened
	 */
	change: (
		file: string,
		mtime: number,
		type: EventType,
		kind: ChangeKind,
	) => void;
	/**
	 * remove event
	 */
	remove: (file: string, type: EventType) => void;
	/**
	 * aggregated event
	 */
	aggregated: (changes: Changes, removals: Removals) => void;
	/**
	 * ready event, once the initial scans of a `watch()` call are done
	 */
	ready: () => void;
};
type WatchpackExports = typeof Watchpack & {
	util: {
		readonly globToRegExp: typeof globToRegExp;
	};
};
/**
 * @typedef {object} WatchpackEvents
 * @property {(file: string, mtime: number, type: EventType, kind: ChangeKind) => void} change change event, `kind` tells what happened
 * @property {(file: string, type: EventType) => void} remove remove event
 * @property {(changes: Changes, removals: Removals) => void} aggregated aggregated event
 * @property {() => void} ready ready event, once the initial scans of a `watch()` call are done
 */
/**
 * @extends {EventEmitter<{ [K in keyof WatchpackEvents]: Parameters<WatchpackEvents[K]> }>}
 */
declare class Watchpack extends EventEmitter<{
	/**
	 * change event, `kind` tells what happened
	 */
	change: [
		file: string,
		mtime: number,
		type: EventType,
		kind: import("./DirectoryWatcher").ChangeKind,
	];
	/**
	 * remove event
	 */
	remove: [file: string, type: EventType];
	/**
	 * aggregated event
	 */
	aggregated: [changes: Changes, removals: Removals];
	/**
	 * ready event, once the initial scans of a `watch()` call are done
	 */
	ready: [];
}> {
	/**
	 * @param {WatchOptions=} options options
	 */
	constructor(options?: WatchOptions | undefined);
	/** @type {WatchOptions} */
	options: WatchOptions;
	aggregateTimeout: number;
	/** @type {NormalizedWatchOptions} */
	watcherOptions: NormalizedWatchOptions;
	/** @type {WatcherManager} */
	watcherManager: WatcherManager;
	/** @type {Map<string, WatchpackFileWatcher>} */
	fileWatchers: Map<string, WatchpackFileWatcher>;
	/** @type {Map<string, WatchpackDirectoryWatcher>} */
	directoryWatchers: Map<string, WatchpackDirectoryWatcher>;
	/** @type {Set<string>} */
	_missing: Set<string>;
	startTime: number | undefined;
	paused: boolean;
	/** @type {Changes} */
	aggregatedChanges: Changes;
	/** @type {Removals} */
	aggregatedRemovals: Removals;
	/** @type {undefined | NodeJS.Timeout} */
	aggregateTimer: undefined | NodeJS.Timeout;
	_onTimeout(): void;
	_watchId: number;
	_readyScheduled: boolean;
	_readyWaiting: boolean;
	_readyEmitted: number;
	/** @type {Iterable<string> | undefined} */
	_requestedFiles: Iterable<string> | undefined;
	/** @type {Iterable<string> | undefined} */
	_requestedDirectories: Iterable<string> | undefined;
	/** @type {Iterable<string> | undefined} */
	_requestedMissing: Iterable<string> | undefined;
	/** @type {Map<string, PathKind> | undefined} */
	_pathKinds: Map<string, PathKind> | undefined;
	/** @type {Set<string> | undefined} */
	_recheck: Set<string> | undefined;
	/**
	 * @overload
	 * @param {string | Iterable<string>} arg1 paths: files, directories or paths that do not exist yet
	 * @param {WatchPathsOptions=} arg2 options
	 * @returns {void}
	 */
	watch(
		arg1: string | Iterable<string>,
		arg2?: WatchPathsOptions | undefined,
	): void;
	/**
	 * @overload
	 * @param {Iterable<string>} arg1 files
	 * @param {Iterable<string>} arg2 directories
	 * @param {number=} arg3 startTime
	 * @returns {void}
	 */
	watch(
		arg1: Iterable<string>,
		arg2: Iterable<string>,
		arg3?: number | undefined,
	): void;
	/**
	 * @overload
	 * @param {WatchMethodOptions} arg1 watch options
	 * @returns {void}
	 */
	watch(arg1: WatchMethodOptions): void;
	/**
	 * Watches more paths, keeping what is watched already. Each path is a
	 * file, a directory or a path that does not exist yet; a stat tells which.
	 * Uses the `startTime` of the latest `watch()` call, emits no "ready".
	 * @param {string | Iterable<string>} paths paths
	 * @returns {void}
	 */
	add(paths: string | Iterable<string>): void;
	/**
	 * Stops watching paths passed to `watch()` or `add()` before, keeping the
	 * others. A path inside a watched directory is still reported for it.
	 * @param {string | Iterable<string>} paths paths
	 * @returns {void}
	 */
	unwatch(paths: string | Iterable<string>): void;
	/**
	 * @returns {{ files: Set<string>, directories: Set<string>, missing: Set<string> }} empty lists
	 */
	_emptyRequested(): {
		files: Set<string>;
		directories: Set<string>;
		missing: Set<string>;
	};
	/**
	 * The paths watched now, as sets that `add()` and `unwatch()` can change.
	 * @returns {{ files: Set<string>, directories: Set<string>, missing: Set<string> }} watched paths
	 */
	_takeRequested(): {
		files: Set<string>;
		directories: Set<string>;
		missing: Set<string>;
	};
	/**
	 * @param {{ files: Set<string>, directories: Set<string>, missing: Set<string> }} requested lists to add to
	 * @param {string | Iterable<string>} paths paths
	 */
	_addPaths(
		requested: {
			files: Set<string>;
			directories: Set<string>;
			missing: Set<string>;
		},
		paths: string | Iterable<string>,
	): void;
	/**
	 * Watches a path given as a plain path as what it is now, e.g. a directory
	 * that was missing before. Also while paused, as changes are collected then.
	 * @param {string} item path
	 */
	_recheckPath(item: string): void;
	/**
	 * @param {Iterable<string>} paths plain paths to check
	 * @returns {boolean} true when one changed its kind and is watched anew
	 */
	_promoteChanged(paths: Iterable<string>): boolean;
	/**
	 * @param {Iterable<string>} files files
	 * @param {Iterable<string>} directories directories
	 * @param {Iterable<string>} missing paths that may not exist
	 * @param {number=} startTime start time
	 */
	_update(
		files: Iterable<string>,
		directories: Iterable<string>,
		missing: Iterable<string>,
		startTime?: number | undefined,
	): void;
	/**
	 * Emits "ready" once the directory watchers of the latest `watch()` call
	 * have done their initial scans, including the nested directories.
	 */
	_waitForReady(): void;
	_checkReady(): void;
	close(): void;
	pause(): void;
	/**
	 * @returns {Record<string, number>} times
	 */
	getTimes(): Record<string, number>;
	/**
	 * @returns {TimeInfoEntries} time info entries
	 */
	getTimeInfoEntries(): TimeInfoEntries;
	/**
	 * @param {TimeInfoEntries} fileTimestamps file timestamps
	 * @param {TimeInfoEntries} directoryTimestamps directory timestamps
	 */
	collectTimeInfoEntries(
		fileTimestamps: TimeInfoEntries,
		directoryTimestamps: TimeInfoEntries,
	): void;
	/**
	 * @returns {Aggregated} aggregated info
	 */
	getAggregated(): Aggregated;
	/**
	 * @param {string} item item
	 * @param {number} mtime mtime
	 * @param {string} file file
	 * @param {EventType} type type
	 * @param {ChangeKind} kind what happened to the file or directory
	 */
	_onChange(
		item: string,
		mtime: number,
		file: string,
		type: EventType,
		kind: ChangeKind,
	): void;
	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @param {EventType} type type
	 */
	_onRemove(item: string, file: string, type: EventType): void;
	_scheduleAggregated(): void;
}
import globToRegExp = require("./util/globToRegExp");
import { EventEmitter } from "events";
declare class WatchpackFileWatcher {
	/**
	 * @param {Watchpack} watchpack watchpack
	 * @param {Watcher<FileWatcherEvents>} watcher watcher
	 * @param {string | string[]} files files
	 */
	constructor(
		watchpack: Watchpack,
		watcher: Watcher<FileWatcherEvents>,
		files: string | string[],
	);
	watchpack: Watchpack;
	/** @type {string[]} */
	files: string[];
	watcher: import("./DirectoryWatcher").Watcher<
		import("./DirectoryWatcher").FileWatcherEvents
	>;
	/**
	 * @param {string | string[]} files files
	 */
	update(files: string | string[]): void;
	close(): void;
}
declare class WatchpackDirectoryWatcher {
	/**
	 * @param {Watchpack} watchpack watchpack
	 * @param {Watcher<DirectoryWatcherEvents>} watcher watcher
	 * @param {string} directories directories
	 */
	constructor(
		watchpack: Watchpack,
		watcher: Watcher<DirectoryWatcherEvents>,
		directories: string,
	);
	watchpack: Watchpack;
	/** @type {string[]} */
	directories: string[];
	watcher: import("./DirectoryWatcher").Watcher<
		import("./DirectoryWatcher").DirectoryWatcherEvents
	>;
	/**
	 * @param {string | string[]} directories directories
	 */
	update(directories: string | string[]): void;
	close(): void;
}
