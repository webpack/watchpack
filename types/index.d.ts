/** @typedef {typeof Watchpack & { util: { readonly globToRegExp: typeof globToRegExp } }} WatchpackExports */
declare const _exports: WatchpackExports;
export = _exports;
import { EventEmitter } from "events";
import globToRegExp = require("./util/globToRegExp");
type WatcherManager = import("./getWatcherManager").WatcherManagerInstance;
type DirectoryWatcher = import("./DirectoryWatcher");
type DirectoryWatcherEvents =
	import("./DirectoryWatcher").DirectoryWatcherEvents;
type FileWatcherEvents = import("./DirectoryWatcher").FileWatcherEvents;
type ChangeKind = import("./DirectoryWatcher").ChangeKind;
type FileChangeKind = import("./DirectoryWatcher").FileChangeKind;
type EventMap = Record<string, (...args: any[]) => any>;
type EventArguments<T extends EventMap> = {
	[K in keyof T]: Parameters<T[K]>;
};
type Watcher<T extends EventMap> =
	import("./DirectoryWatcher").WatcherInstance<T>;
type IgnoredFunction = (item: string) => boolean;
type Ignored =
	(string | RegExp | IgnoredFunction)[] | RegExp | string | IgnoredFunction;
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
	/**
	 * false to report errors for entries that cannot be read for lack of permission
	 */
	ignorePermissionErrors?: boolean | undefined;
	/**
	 * false when watching must not keep the process running, otherwise true
	 */
	persistent?: boolean | undefined;
};
type AwaitWriteFinishOptions = {
	stabilityThreshold?: number;
	pollInterval?: number;
};
type WatchOptions = WatcherOptions & {
	aggregateTimeout?: number;
	ignoreInitial?: boolean;
	alwaysStat?: boolean;
	atomic?: boolean | number;
	cwd?: string;
	depth?: number;
	awaitWriteFinish?: boolean | AwaitWriteFinishOptions;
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
	/**
	 * false to report errors for entries that cannot be read for lack of permission
	 */
	ignorePermissionErrors?: boolean | undefined;
	/**
	 * false when watching must not keep the process running, otherwise true
	 */
	persistent: boolean;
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
type LazyTimeInfoEntries = {
	fileTimeInfoEntries: TimeInfoEntries;
	contextTimeInfoEntries: TimeInfoEntries;
};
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
type WatchPathsOptions = {
	startTime?: number;
};
type Stats = import("fs").Stats;
type HeldRemoval = {
	timer: NodeJS.Timeout;
	report: () => void;
};
type PendingWrite = {
	item: string;
	mtime: number;
	file: string;
	type: EventType;
	kind: ChangeKind;
	size: number;
	fileMtime: number;
	gone: boolean;
	since: number;
	writes: number;
	timer: NodeJS.Timeout | undefined;
};
declare class WatchpackFileWatcher {
	watchpack: Watchpack;
	/** @type {string | string[]} */
	paths: string | string[];
	watcher: Watcher<import("./DirectoryWatcher").FileWatcherEvents>;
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
	/**
	 * @returns {string[]} the paths the watcher reports, symlinks to the file included
	 */
	get files(): string[];
	/**
	 * @param {string | string[]} files the paths the watcher reports
	 */
	set files(files: string | string[]);
	/**
	 * @param {string | string[]} files files
	 */
	update(files: string | string[]): void;
	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err: unknown, seen: Set<unknown>): boolean;
	close(): void;
}
declare class WatchpackDirectoryWatcher {
	watchpack: Watchpack;
	/** @type {string[]} */
	directories: string[];
	watcher: Watcher<import("./DirectoryWatcher").DirectoryWatcherEvents>;
	/**
	 * @param {Watchpack} watchpack watchpack
	 * @param {Watcher<DirectoryWatcherEvents>} watcher watcher
	 * @param {string | string[]} directories directories
	 */
	constructor(
		watchpack: Watchpack,
		watcher: Watcher<DirectoryWatcherEvents>,
		directories: string | string[],
	);
	/**
	 * @param {string | string[]} directories directories
	 */
	update(directories: string | string[]): void;
	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err: unknown, seen: Set<unknown>): boolean;
	close(): void;
}
type WatchpackEvents = {
	/**
	 * change event, `kind` tells what happened, `stats` are passed with `alwaysStat`
	 */
	change: (
		file: string,
		mtime: number,
		type: EventType,
		kind: ChangeKind,
		stats?: Stats,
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
	/**
	 * error event, for watcher and scan errors, which are logged when no listener is attached
	 */
	error: (err: unknown) => void;
};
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
declare class Watchpack extends EventEmitter<EventArguments<WatchpackEvents>> {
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
	/** @type {number | undefined} */
	startTime: number | undefined;
	paused: boolean;
	/** @type {Changes} */
	aggregatedChanges: Changes;
	/** @type {Removals} */
	aggregatedRemovals: Removals;
	/** @type {import("./TimeInfoSnapshot").TimeInfoSnapshot | undefined} */
	_timeInfoSnapshot: import("./TimeInfoSnapshot").TimeInfoSnapshot | undefined;
	/** @type {undefined | NodeJS.Timeout} */
	aggregateTimer: undefined | NodeJS.Timeout;
	_atomicDelay: number;
	/** @type {Map<string, Map<string, HeldRemoval>> | undefined} held removals by watched item and file */
	_heldRemovals: Map<string, Map<string, HeldRemoval>> | undefined;
	/** @type {string | undefined} */
	_cwd: string | undefined;
	/** @type {number | undefined} */
	_depth: number | undefined;
	/** @type {{ stabilityThreshold: number, pollInterval: number } | undefined} */
	_awaitWriteFinish:
		| {
				stabilityThreshold: number;
				pollInterval: number;
		  }
		| undefined;
	/** @type {Map<string, PendingWrite> | undefined} */
	_pendingWrites: Map<string, PendingWrite> | undefined;
	/** @type {WeakSet<Error> | undefined} */
	_emittedErrors: WeakSet<Error> | undefined;
	_watchId: number;
	/** @type {Map<string, Map<WatchpackFileWatcher | WatchpackDirectoryWatcher, { startTime: number }>>} */
	_catchUps: Map<
		string,
		Map<
			WatchpackFileWatcher | WatchpackDirectoryWatcher,
			{
				startTime: number;
			}
		>
	>;
	_readyScheduled: boolean;
	_readyWaiting: boolean;
	_readyEmitted: number;
	/**
	 * @param {WatchOptions=} options options
	 */
	constructor(options?: WatchOptions | undefined);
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
	watch(
		arg1: string | Iterable<string>,
		arg2?: WatchPathsOptions | undefined,
	): void;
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
	watch(
		arg1: Iterable<string>,
		arg2: Iterable<string>,
		arg3?: number | undefined,
	): void;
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
	watch(arg1: WatchMethodOptions): void;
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
	add(
		arg1: string | Iterable<string>,
		arg2?: WatchPathsOptions | undefined,
	): this;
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
	add(arg1: WatchMethodOptions): this;
	/**
	 * A watcher that is kept reports the paths added to it from now on. The
	 * change since the start time that a new watcher would report on attach
	 * is reported for them, and not again for the paths it reported before.
	 * @param {WatchpackFileWatcher | WatchpackDirectoryWatcher} w watcher
	 * @param {string[]} before paths it reported before
	 * @param {number | undefined} startTime start time
	 */
	_catchUp(
		w: WatchpackFileWatcher | WatchpackDirectoryWatcher,
		before: string[],
		startTime: number | undefined,
	): void;
	/**
	 * What a new watcher with the start time would get reported on attach.
	 * @param {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} watcher watcher
	 * @param {number} startTime start time
	 * @returns {[string | undefined, number, EventType, ChangeKind][]} file, time, type and kind of each change
	 */
	_catchUpEvents(
		watcher: Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>,
		startTime: number,
	): [string | undefined, number, EventType, ChangeKind][];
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
	remove(arg1: string | Iterable<string>): this;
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
	remove(arg1: WatchMethodOptions): this;
	/**
	 * The paths watched now, as `watch()` takes them: `watch(getWatched())`
	 * changes nothing. Ignored paths are not watched. With the `cwd` option,
	 * paths are relative to it, as reported paths are.
	 * @returns {{ files: string[], directories: string[], missing: string[] }} the watched paths
	 */
	getWatched(): {
		files: string[];
		directories: string[];
		missing: string[];
	};
	/**
	 * @param {string | Iterable<string> | WatchMethodOptions} arg1 paths, files or watch options
	 * @param {Iterable<string> | WatchPathsOptions=} arg2 directories or options
	 * @param {number=} arg3 startTime
	 * @param {boolean=} noDefaultStartTime true to leave a missing start time undefined
	 * @returns {{ files: Iterable<string>, directories: Iterable<string>, missing: Iterable<string>, startTime: number | undefined }} what to watch, paths resolved
	 */
	_parseWatchArgs(
		arg1: string | Iterable<string> | WatchMethodOptions,
		arg2?: (Iterable<string> | WatchPathsOptions) | undefined,
		arg3?: number | undefined,
		noDefaultStartTime?: boolean | undefined,
	): {
		files: Iterable<string>;
		directories: Iterable<string>;
		missing: Iterable<string>;
		startTime: number | undefined;
	};
	/**
	 * @param {Iterable<string>} files files
	 * @param {Iterable<string>} directories directories
	 * @param {Iterable<string>} missing missing paths
	 * @returns {{ fileWatchersNeeded: Map<string, string | string[]>, directoryWatchersNeeded: Map<string, string | string[]>, missingFiles: Set<string> }} the watchers the paths need, by the path they watch, with the paths they report
	 */
	_neededWatchers(
		files: Iterable<string>,
		directories: Iterable<string>,
		missing: Iterable<string>,
	): {
		fileWatchersNeeded: Map<string, string | string[]>;
		directoryWatchersNeeded: Map<string, string | string[]>;
		missingFiles: Set<string>;
	};
	/**
	 * @param {Map<string, string | string[]>} fileWatchersNeeded file watchers to create
	 * @param {Map<string, string | string[]>} directoryWatchersNeeded directory watchers to create
	 * @param {number | undefined} startTime start time
	 * @param {(WatchpackFileWatcher | WatchpackDirectoryWatcher)[]} unneeded watchers to close, once the new ones exist
	 */
	_createWatchers(
		fileWatchersNeeded: Map<string, string | string[]>,
		directoryWatchersNeeded: Map<string, string | string[]>,
		startTime: number | undefined,
		unneeded: (WatchpackFileWatcher | WatchpackDirectoryWatcher)[],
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
	getTimeInfoEntries(
		options?:
			| {
					lazy?: false;
			  }
			| undefined,
	): TimeInfoEntries;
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
	getTimeInfoEntries(options: { lazy: true }): LazyTimeInfoEntries;
	/**
	 * @param {TimeInfoEntries} fileTimestamps file timestamps
	 * @param {TimeInfoEntries} directoryTimestamps directory timestamps
	 */
	collectTimeInfoEntries(
		fileTimestamps: TimeInfoEntries,
		directoryTimestamps: TimeInfoEntries,
	): void;
	/**
	 * @returns {DirectoryWatcher[]} the directory watchers of this instance, in order
	 */
	_getAllDirectoryWatchers(): DirectoryWatcher[];
	/**
	 * Fills the lazy maps of `getTimeInfoEntries` and ends them, so they keep the entries
	 * of their time once the watchers they read from change or close.
	 */
	_releaseTimeInfoSnapshot(): void;
	/**
	 * @returns {Aggregated} aggregated info
	 */
	getAggregated(): Aggregated;
	/**
	 * Emits an error to the `error` listeners, once per error even when several
	 * subscriptions of this instance share the directory watcher that failed.
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	_onError(err: unknown, seen: Set<unknown>): boolean;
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
	 * @param {number} mtime mtime
	 * @param {string} file file
	 * @param {EventType} type type
	 * @param {ChangeKind} kind what happened to the file or directory
	 */
	_reportChange(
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
	 * @param {boolean=} isFile true when a watched file was removed
	 */
	_onRemove(
		item: string,
		file: string,
		type: EventType,
		isFile?: boolean | undefined,
	): void;
	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @param {EventType} type type
	 */
	_reportRemove(item: string, file: string, type: EventType): void;
	/**
	 * With the `atomic` option, holds back the removal of a file for a moment:
	 * when the file comes back meanwhile, one change is reported instead.
	 * @param {string} item item
	 * @param {string} file file
	 * @param {() => void} report reports the removal
	 * @returns {boolean} true when the removal is held back
	 */
	_holdRemoval(item: string, file: string, report: () => void): boolean;
	/**
	 * Takes a held removal out, stopping its timer.
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {HeldRemoval | undefined} the held removal, if any
	 */
	_takeRemoval(item: string, file: string): HeldRemoval | undefined;
	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {boolean} true when a removal of the file is held back
	 */
	_isRemovalHeld(item: string, file: string): boolean;
	/**
	 * @param {string} item item
	 * @param {string} file file
	 * @returns {boolean} true when a removal of the file was held back
	 */
	_releaseRemoval(item: string, file: string): boolean;
	/**
	 * Reports a held removal now.
	 * @param {string} item item
	 * @param {string} file file
	 */
	_settleRemoval(item: string, file: string): void;
	/**
	 * Reports now the held removals of a watched item.
	 * @param {string} item item
	 */
	_settleRemovalsOf(item: string): void;
	/**
	 * Drops the held removals of items that are not watched anymore.
	 */
	_dropUnwatchedRemovals(): void;
	/**
	 * Records the held removals at once, so a paused or closed watcher still
	 * knows them.
	 */
	_flushHeldRemovals(): void;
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
	_waitForWriteFinish(
		key: string,
		item: string,
		mtime: number,
		file: string,
		type: EventType,
		kind: ChangeKind,
	): void;
	/**
	 * @param {PendingWrite} pending a held back change
	 * @param {() => void} check checks whether it is still being written
	 */
	_checkPendingWriteLater(pending: PendingWrite, check: () => void): void;
	/**
	 * @param {PendingWrite} pending a held back change
	 */
	_reportPendingWrite(pending: PendingWrite): void;
	/**
	 * @param {string} key item and file
	 * @param {PendingWrite} pending a held back change
	 */
	_dropPendingWrite(key: string, pending: PendingWrite): void;
	/**
	 * @param {string} item item
	 */
	_dropPendingWritesOf(item: string): void;
	/**
	 * Drops the held back changes of items that are not watched anymore.
	 */
	_dropUnwatchedWrites(): void;
	/**
	 * Records the held back changes at once, so a paused or closed watcher
	 * still knows them.
	 */
	_flushPendingWrites(): void;
	_scheduleAggregated(): void;
	_onTimeout(): void;
	/**
	 * @param {string} file absolute path
	 * @returns {string} the path to report: relative to `cwd` when it is set
	 */
	_relative(file: string): string;
}
type WatchpackExports = typeof Watchpack & {
	util: {
		readonly globToRegExp: typeof globToRegExp;
	};
};
declare namespace _exports {
	export {
		WatcherManager,
		DirectoryWatcher,
		DirectoryWatcherEvents,
		FileWatcherEvents,
		ChangeKind,
		FileChangeKind,
		EventMap,
		EventArguments,
		Watcher,
		IgnoredFunction,
		Ignored,
		WatcherOptions,
		AwaitWriteFinishOptions,
		WatchOptions,
		NormalizedWatchOptions,
		EventType,
		Entry,
		OnlySafeTimeEntry,
		ExistenceOnlyTimeEntry,
		TimeInfoEntries,
		LazyTimeInfoEntries,
		Changes,
		Removals,
		Aggregated,
		WatchMethodOptions,
		Times,
		WatchPathsOptions,
		Stats,
		HeldRemoval,
		PendingWrite,
		WatchpackEvents,
		WatchpackExports,
	};
}
