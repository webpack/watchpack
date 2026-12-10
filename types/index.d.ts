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
		AwaitWriteFinishOptions,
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
		WatchPathsOptions,
		PendingWrite,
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
type AwaitWriteFinishOptions = {
	stabilityThreshold?: number;
	pollInterval?: number;
};
type WatchOptions = WatcherOptions & {
	aggregateTimeout?: number;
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
type WatchPathsOptions = {
	startTime?: number;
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
	/**
	 * error event, for watcher and scan errors, which are logged when no listener is attached
	 */
	error: (err: unknown) => void;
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
 * @property {(err: unknown) => void} error error event, for watcher and scan errors, which are logged when no listener is attached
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
	/**
	 * error event, for watcher and scan errors, which are logged when no listener is attached
	 */
	error: [err: unknown];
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
	/** @type {{ stabilityThreshold: number, pollInterval: number } | undefined} */
	_awaitWriteFinish:
		| {
				stabilityThreshold: number;
				pollInterval: number;
		  }
		| undefined;
	/** @type {Map<string, PendingWrite> | undefined} */
	_pendingWrites: Map<string, PendingWrite> | undefined;
	_watchId: number;
	_readyScheduled: boolean;
	_readyWaiting: boolean;
	_readyEmitted: number;
	/**
	 * @overload
	 * @param {string | Iterable<string>} arg1 paths, each watched as the file, directory or missing path it is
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
	 */
	_onRemove(item: string, file: string, type: EventType): void;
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
	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err: unknown, seen: Set<unknown>): boolean;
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
	/**
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen owners already reached
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err: unknown, seen: Set<unknown>): boolean;
	close(): void;
}
