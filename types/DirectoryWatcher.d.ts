export = DirectoryWatcher;
import { EventEmitter } from "events";
import watchEventSource = require("./watchEventSource");
type IgnoredFunction = import("./index").IgnoredFunction;
type EventType = import("./index").EventType;
type TimeInfoEntries = import("./index").TimeInfoEntries;
type Entry = import("./index").Entry;
type ExistenceOnlyTimeEntry = import("./index").ExistenceOnlyTimeEntry;
type OnlySafeTimeEntry = import("./index").OnlySafeTimeEntry;
type TimeInfoEntry = import("./TimeInfoSnapshot").TimeInfoEntry;
type TimeInfoEntryState = import("./TimeInfoSnapshot").TimeInfoEntryState;
type EventMap = import("./index").EventMap;
type EventArguments<T extends EventMap> = import("./index").EventArguments<T>;
type WatcherManager = import("./getWatcherManager").WatcherManagerInstance;
type EventSourceWatcher = import("./watchEventSource").Watcher;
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
declare const EXISTANCE_ONLY_TIME_ENTRY: ExistenceOnlyTimeEntry;
type AnyWatcher = Watcher<DirectoryWatcherEvents> | Watcher<FileWatcherEvents>;
type FileChangeKind = "add" | "change";
type ChangeKind = "add" | "add-dir" | "change" | "unlink" | "unlink-dir";
type FileWatcherEvents = {
	/**
	 * initial missing event
	 */
	"initial-missing": (type: EventType) => void;
	/**
	 * change event, `kind` is "add" when the file appeared, `isDirectory` is true when a directory appeared
	 */
	change: (
		mtime: number,
		type: EventType,
		initial: boolean,
		kind: FileChangeKind,
		isDirectory?: boolean,
	) => void;
	/**
	 * remove event, `isFile` is true when a file was removed and false for a directory
	 */
	remove: (type: EventType, isFile?: boolean) => void;
	/**
	 * closed event
	 */
	closed: () => void;
};
type DirectoryWatcherEvents = {
	/**
	 * initial missing event
	 */
	"initial-missing": (type: EventType) => void;
	/**
	 * change event, `kind` tells an added, changed or removed file or directory
	 */
	change: (
		file: string,
		mtime: number | null,
		type: EventType,
		initial: boolean,
		kind: ChangeKind,
	) => void;
	/**
	 * remove event
	 */
	remove: (type: EventType) => void;
	/**
	 * closed event
	 */
	closed: () => void;
};
type ErrorOwner = {
	/**
	 * takes an error, true when a listener took it
	 */
	onError: (err: unknown, seen: Set<unknown>, last: number) => boolean;
};
/**
 * @template {EventMap} T
 * @extends {EventEmitter<EventArguments<T>>}
 */
declare class Watcher<T extends EventMap> extends EventEmitter<
	EventArguments<T>
> {
	directoryWatcher: DirectoryWatcher;
	path: string;
	givenPath: string;
	startTime: number | undefined;
	closed: boolean;
	attached: boolean;
	/**
	 * what it gets reported on attach with start time 0, until then: the
	 * scan that is reporting one of them right now does not report it again
	 * @type {Set<string> | undefined}
	 */
	knownOnAttach: Set<string> | undefined;
	initialMissingOnAttach: boolean;
	seq: number;
	depth: number;
	/**
	 * whom the listeners of this watcher forward events to, so that they
	 * can be shared functions rather than closures per watcher
	 * @type {unknown}
	 */
	owner: unknown;
	/**
	 * @param {DirectoryWatcher} directoryWatcher a directory watcher
	 * @param {string} target a target to watch
	 * @param {number=} startTime start time
	 */
	constructor(
		directoryWatcher: DirectoryWatcher,
		target: string,
		startTime?: number | undefined,
	);
	/**
	 * @param {number} mtime mtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @returns {boolean} true of start time less than mtile, otherwise false
	 */
	checkStartTime(mtime: number, initial: boolean): boolean;
	close(): void;
}
type InitialScanRemoved = Set<string>;
type SymlinkScope = {
	/**
	 * the link that follows each real path
	 */
	owners: Map<string, string>;
	/**
	 * other links to each followed real path, with the directory watcher they are in, to follow one when the owner goes
	 */
	waiting: Map<string, Map<string, DirectoryWatcher>>;
};
type WatchpackEvents = {
	/**
	 * change event
	 */
	change: (
		target: string,
		mtime: string,
		type: EventType,
		initial: boolean,
	) => void;
	/**
	 * closed event
	 */
	closed: () => void;
};
type DirectoryWatcherOptions = {
	/**
	 * true when need to resolve symlinks and watch symlink and real file, otherwise false
	 */
	followSymlinks?: boolean | undefined;
	/**
	 * ignore some files from watching (glob pattern or regexp)
	 */
	ignored?: IgnoredFunction | undefined;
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
declare class DirectoryWatcher extends EventEmitter<
	EventArguments<WatchpackEvents>
> {
	/** @type {WatcherManager} */
	watcherManager: WatcherManager;
	options: DirectoryWatcherOptions;
	reportPermissionErrors: boolean;
	path: string;
	pathKey: string;
	/** @type {Map<string, Entry>} */
	files: Map<string, Entry>;
	/** @type {Map<string, number>} */
	filesWithoutCase: Map<string, number>;
	/** @type {boolean | undefined} */
	caseInsensitive: boolean | undefined;
	/** @type {Map<string, Watcher<DirectoryWatcherEvents> | boolean>} */
	directories: Map<string, Watcher<DirectoryWatcherEvents> | boolean>;
	/** @type {Map<string, number>} */
	directoriesWithoutCase: Map<string, number>;
	/** @type {Map<string, number>} */
	directorySafeTimes: Map<string, number>;
	/** @type {Map<string, Watcher<FileWatcherEvents>>} */
	_symlinkTargetWatchers: Map<string, Watcher<FileWatcherEvents>>;
	/** @type {Set<string> | undefined} */
	_missingSymlinkTargets: Set<string> | undefined;
	lastWatchEvent: number;
	lastRemoval: number;
	initialScan: boolean;
	/** @type {undefined | (() => void)[]} */
	_readyCallbacks: undefined | (() => void)[];
	/** @type {undefined | Set<() => void>} */
	_pendingReady: undefined | Set<() => void>;
	_pendingSymlinks: number;
	ignored: import("./index").IgnoredFunction;
	persistent: boolean;
	nestedWatching: boolean;
	watchDepth: number;
	/** @type {number | false} */
	polledWatching: number | false;
	/** @type {undefined | NodeJS.Timeout} */
	timeout: undefined | NodeJS.Timeout;
	/** @type {null | InitialScanRemoved} */
	initialScanRemoved: null | InitialScanRemoved;
	/** @type {undefined | number} */
	initialScanFinished: undefined | number;
	/** @type {Map<string, number>} */
	removedTimes: Map<string, number>;
	droppedRemovalTime: number;
	/** @type {Map<string, AnyWatcher | Set<AnyWatcher>>} */
	watchers: Map<string, AnyWatcher | Set<AnyWatcher>>;
	/** @type {Watcher<FileWatcherEvents> | null} */
	parentWatcher: Watcher<FileWatcherEvents> | null;
	/** @type {undefined | NodeJS.Timeout} */
	retryTimeout: undefined | NodeJS.Timeout;
	refs: number;
	/** @type {Map<string, boolean>} */
	_activeEvents: Map<string, boolean>;
	closed: boolean;
	scanning: boolean;
	scanAgain: boolean;
	scanAgainInitial: boolean;
	exists: boolean;
	_listed: boolean;
	removalReported: boolean;
	/** @type {string[] | undefined} */
	realChain: string[] | undefined;
	/** @type {SymlinkScope | undefined} */
	symlinkScope: SymlinkScope | undefined;
	/** @type {Map<string, string> | undefined} */
	_followedSymlinkDirs: Map<string, string> | undefined;
	/** @type {Map<string, number> | undefined} */
	_symlinkResolutions: Map<string, number> | undefined;
	_followSymlinksAfterScan: boolean;
	_removals: number;
	/** @type {Map<string, NodeJS.ErrnoException> | undefined} */
	_permissionErrors: Map<string, NodeJS.ErrnoException> | undefined;
	watcher: watchEventSource.Watcher | null | undefined;
	/**
	 * @param {WatcherManager} watcherManager a watcher manager
	 * @param {string} directoryPath directory path
	 * @param {DirectoryWatcherOptions=} options options
	 */
	constructor(
		watcherManager: WatcherManager,
		directoryPath: string,
		options?: DirectoryWatcherOptions | undefined,
	);
	createWatcher(): void;
	/**
	 * @template {(watcher: Watcher<EventMap>) => void} T
	 * @param {string} path path
	 * @param {T} fn function
	 */
	forEachWatcher<T extends (watcher: Watcher<EventMap>) => void>(
		path: string,
		fn: T,
	): void;
	/**
	 * Emits "remove" to the watchers of a removed item.
	 * @param {string} itemPath an item path
	 * @param {EventType} type event type
	 * @param {boolean} isFile true when a file was removed, not a directory
	 */
	emitRemove(itemPath: string, type: EventType, isFile: boolean): void;
	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type even type
	 */
	setMissing(itemPath: string, initial: boolean, type: EventType): void;
	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type event type
	 */
	removeDirectory(itemPath: string, initial: boolean, type: EventType): void;
	/**
	 * @param {string} itemPath an item path
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type event type
	 */
	removeFile(itemPath: string, initial: boolean, type: EventType): void;
	/**
	 * Remembers when a file or directory was removed, for watchers that attach
	 * later.
	 * @param {string} itemPath an item path
	 */
	setRemovedTime(itemPath: string): void;
	/**
	 * @param {string} target a target to set file time
	 * @param {number} mtime mtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {boolean} ignoreWhenEqual true to ignore when equal, otherwise false
	 * @param {EventType} type type
	 */
	setFileTime(
		target: string,
		mtime: number,
		initial: boolean,
		ignoreWhenEqual: boolean,
		type: EventType,
	): void;
	/**
	 * @param {string} directoryPath directory path
	 * @param {number} birthtime birthtime
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {EventType} type even type
	 * @param {string=} realPath real path of a symlinked directory that is followed
	 */
	setDirectory(
		directoryPath: string,
		birthtime: number,
		initial: boolean,
		type: EventType,
		realPath?: string | undefined,
	): void;
	/**
	 * Reports what is known already in a directory that appeared, when its
	 * nested watcher was reused: another watcher may have scanned it before,
	 * so no scan reports its content again. Later scan results come as events.
	 * @param {string} directoryPath directory path
	 * @param {EventType} type event type
	 */
	reportKnownContent(directoryPath: string, type: EventType): void;
	/**
	 * What the scans found in this directory and in the nested ones: only
	 * real names, not the paths that watchers subscribed to (on a
	 * case-insensitive file system those can name a file in other casing)
	 * @param {Map<string, Entry>} files files found
	 * @param {string[]} directories directories found
	 */
	collectScanned(files: Map<string, Entry>, directories: string[]): void;
	/**
	 * @param {string} directoryPath directory path
	 * @param {string=} realPath real path of a symlinked directory that is followed
	 * @param {boolean=} appeared true when the directory appeared after the initial scan: all its content is new then
	 */
	createNestedWatcher(
		directoryPath: string,
		realPath?: string | undefined,
		appeared?: boolean | undefined,
	): void;
	/**
	 * @returns {boolean} true while subdirectories are watched too: a watcher of this directory itself asks for at least one level of them
	 */
	descends(): boolean;
	/**
	 * Watches as many levels of subdirectories as the watchers of this
	 * directory itself ask for, after one of them was added or closed or
	 * asks for another depth.
	 */
	updateNesting(): void;
	/**
	 * Watches the subdirectories, after nested watching started or the
	 * watchers of this directory itself asked for subdirectories again.
	 */
	startDescending(): void;
	/**
	 * Stops watching the subdirectories, once no watcher of this directory
	 * itself asks for them. The symlinked directories it followed are left to
	 * other links.
	 */
	stopDescending(): void;
	/**
	 * Links of this directory that wait for another link to give up a
	 * symlinked directory wait no more.
	 */
	leaveSymlinkWaiting(): void;
	/**
	 * Follows the symlinks among the known files, now or once the initial
	 * scan is done.
	 */
	followSymlinksLater(): void;
	/**
	 * @param {boolean} flag true when nested, otherwise false
	 */
	setNestedWatching(flag: boolean): void;
	/**
	 * Follows the symlinks among the known files, once nested watching starts
	 * after they were scanned.
	 */
	followKnownSymlinks(): void;
	/**
	 * @returns {SymlinkScope} the symlinked directories followed in this tree
	 */
	getSymlinkScope(): SymlinkScope;
	/**
	 * @returns {string[]} real paths of this directory and of the symlinked directories followed to reach it
	 */
	getRealChain(): string[];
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
	followSymlinkDirectory(itemPath: string, realPath: string): boolean;
	/**
	 * Lets another link to a real path follow it, once the link that
	 * followed it no longer does.
	 * @param {string} realPath real path of a symlinked directory
	 * @param {string} itemPath the link that followed it
	 */
	releaseSymlinkTarget(realPath: string, itemPath: string): void;
	/**
	 * Forgets a link that waited to follow a symlinked directory.
	 * @param {string} itemPath path of the link
	 */
	forgetWaitingSymlink(itemPath: string): void;
	/**
	 * @param {string} itemPath path of a directory entry that is no longer followed as a symlinked directory
	 */
	unfollowSymlinkDirectory(itemPath: string): void;
	/**
	 * Watches the target of a symlink to a file outside this directory, or
	 * stops watching the old one.
	 * @param {string} itemPath path of the symlink
	 * @param {string | null} realPath real path of its target, null when there is none to watch
	 */
	updateSymlinkTarget(itemPath: string, realPath: string | null): void;
	/**
	 * Invalidates a symlink whose target disappeared or reappeared. The link
	 * remains present, with its timestamp preserved on removal for later polls.
	 * @param {string} itemPath path of the symlink
	 * @param {EventType} type event type
	 * @param {boolean} missing true when the target disappeared, false when it reappeared
	 * @param {number=} mtime timestamp to record when it reappeared
	 * @returns {boolean} true when the transition was reported
	 */
	onSymlinkTargetChange(
		itemPath: string,
		type: EventType,
		missing: boolean,
		mtime?: number | undefined,
	): boolean;
	/**
	 * Resolves a symlink for nested watching with followSymlinks.
	 * @param {string} itemPath path of the symlink
	 * @param {(kind: "file" | "directory" | "other" | "stale", realPath?: string, targetStats?: import("fs").Stats, previous?: string) => void} callback called with what the symlink is followed as, "stale" when a newer observation of it superseded this one, and the real path it followed before
	 */
	resolveSymlink(
		itemPath: string,
		callback: (
			kind: "file" | "directory" | "other" | "stale",
			realPath?: string,
			targetStats?: import("fs").Stats,
			previous?: string,
		) => void,
	): void;
	/**
	 * Applies what lstat says about an item of this directory.
	 * @param {string} itemPath an item path
	 * @param {import("fs").Stats} stats lstat of the item
	 * @param {boolean} initial true when initial, otherwise false
	 * @param {boolean} scan true when the item was seen in a scan, false for an event
	 * @param {EventType} type event type, for an event
	 * @param {() => void} callback called once applied
	 */
	applyStats(
		itemPath: string,
		stats: import("fs").Stats,
		initial: boolean,
		scan: boolean,
		type: EventType,
		callback: () => void,
	): void;
	/**
	 * @param {Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>} watcher a watcher of this directory watcher that was closed
	 */
	onWatcherClosed(
		watcher: Watcher<FileWatcherEvents> | Watcher<DirectoryWatcherEvents>,
	): void;
	/**
	 * @param {string} target a target to watch
	 * @param {number=} startTime start time
	 * @param {number=} depth for this directory itself: how many levels of its subdirectories are watched too, all by default
	 * @returns {Watcher<DirectoryWatcherEvents> | Watcher<FileWatcherEvents>} watcher
	 */
	watch(
		target: string,
		startTime?: number | undefined,
		depth?: number | undefined,
	): Watcher<DirectoryWatcherEvents> | Watcher<FileWatcherEvents>;
	/**
	 * Reports the directory itself as added to its watchers with start time 0,
	 * once the first listing found it.
	 */
	reportAddedToStartTimeZero(): void;
	/**
	 * What is known about the target, as the initial scan reports it to a
	 * watcher that attached with start time 0.
	 * @param {string} target the watched path
	 * @returns {[string | undefined, number, "add" | "add-dir"][]} the path (none for the target itself), mtime and kind of each known entry
	 */
	collectKnown(
		target: string,
	): [string | undefined, number, "add" | "add-dir"][];
	/**
	 * @param {Set<DirectoryWatcher>} visited directory watchers already counted
	 * @param {number=} depth how many levels of subdirectories count
	 * @returns {number} the latest safe time or removal of this directory and, while nested watching, its subdirectories
	 */
	getSafeTime(
		visited: Set<DirectoryWatcher>,
		depth?: number | undefined,
	): number;
	/**
	 * @param {EventType} eventType event type
	 * @param {string=} filename filename
	 */
	onWatchEvent(eventType: EventType, filename?: string | undefined): void;
	/**
	 * @param {unknown=} err error
	 */
	onWatcherError(err?: unknown | undefined): void;
	/**
	 * Polls the directory, which still exists, when the OS cannot watch it.
	 * @param {unknown} err watcher limit error
	 */
	pollAfterWatcherLimit(err: unknown): void;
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
	reportPermissionError(
		err: NodeJS.ErrnoException,
		label: string,
		itemPath: string,
	): boolean;
	/**
	 * Forgets the permission error of an entry that can be read again, or is
	 * gone.
	 * @param {string} itemPath an entry
	 */
	forgetPermissionError(itemPath: string): void;
	/**
	 * Collects the permission errors kept for the entries of this directory
	 * and, while nested watching, of its subdirectories, as their errors reach
	 * the watchers of this directory too.
	 * @param {Set<NodeJS.ErrnoException>} errors the errors found
	 * @param {number} depth how many levels of subdirectories count
	 * @param {Set<DirectoryWatcher>} visited directory watchers already counted
	 */
	collectPermissionErrors(
		errors: Set<NodeJS.ErrnoException>,
		depth: number,
		visited: Set<DirectoryWatcher>,
	): void;
	/**
	 * Passes the permission errors reported before a watcher attached to it,
	 * as the scan that found them does not report them again: for the watched
	 * entry, or for a watcher of this directory, for every entry in it and in
	 * the subdirectories it watches.
	 * @param {AnyWatcher} watcher a watcher that attached now
	 */
	replayPermissionErrors(watcher: AnyWatcher): void;
	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	onStatsError(err?: (Error | NodeJS.ErrnoException) | undefined): void;
	/**
	 * Passes an error to the `error` listeners of the Watchpack instances that
	 * use this directory, or logs it when none listens.
	 * @param {unknown} err error
	 * @param {string} label what failed, for the log
	 */
	reportError(err: unknown, label: string): void;
	/**
	 * Passes an error to the owners of the watchers of this directory: the
	 * Watchpack subscriptions, and the directory watchers that watch this one
	 * as nested directory or symlink target.
	 * @param {unknown} err error
	 * @param {Set<unknown>} seen directory watchers and Watchpack instances already reached, so each gets an error once
	 * @param {number} last seq of the last watcher created when the error happened: watchers created later, e.g. by a listener, do not get it
	 * @returns {boolean} true when a listener took the error
	 */
	onError(err: unknown, seen: Set<unknown>, last: number): boolean;
	/**
	 * Calls back once the initial scan of this directory, the discovery of the
	 * symlinks it follows, and the same for the nested directories watched at
	 * that point, are done (or the watcher closed).
	 * @param {() => void} callback callback
	 */
	whenReady(callback: () => void): void;
	/**
	 * @param {DirectoryWatcher[]} nested the nested watchers waited for
	 * @returns {boolean} true when the wait for them may not be enough anymore: symlinks to resolve, or nested watchers not waited for
	 */
	nestedChanged(nested: DirectoryWatcher[]): boolean;
	flushReadyCallbacks(): void;
	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	onScanError(err?: (Error | NodeJS.ErrnoException) | undefined): void;
	/**
	 * @param {Error | NodeJS.ErrnoException=} err error
	 */
	logScanError(err?: (Error | NodeJS.ErrnoException) | undefined): void;
	onScanFinished(): void;
	/**
	 * @param {string} reason a reason
	 * @param {boolean=} gone false when the directory may still be there, e.g. but unreadable
	 */
	onDirectoryRemoved(reason: string, gone?: boolean | undefined): void;
	/**
	 * Watches the directory anew, e.g. after it was replaced by another one.
	 */
	restartWatcher(): void;
	/**
	 * Creates the watcher once the parent directory reports this path.
	 * @param {number} mtime mtime
	 * @param {EventType} type type
	 */
	retryWatcher(mtime: number, type: EventType): void;
	/**
	 * @param {number=} startTime start time of the watcher in the parent directory
	 * @param {boolean=} gone true when the directory was found missing
	 */
	watchInParentDirectory(
		startTime?: number | undefined,
		gone?: boolean | undefined,
	): void;
	/**
	 * The parent directory reports this path only when it changes there: one
	 * that missed the removal still lists it, and reports nothing when it is
	 * created again.
	 */
	checkParentDirectory(): void;
	/**
	 * @param {boolean} initial true when initial, otherwise false
	 */
	doScan(initial: boolean): void;
	/**
	 * @returns {Record<string, number>} times
	 */
	getTimes(): Record<string, number>;
	/**
	 * The directory watchers `collectTimeInfoEntries` collects with this one.
	 * @returns {DirectoryWatcher[]} the nested directory watchers, in order
	 */
	getNestedTimeInfoWatchers(): DirectoryWatcher[];
	/**
	 * Whether a watcher was given its path in another spelling, e.g. with
	 * other separators: then any watcher may set the entry of a key.
	 * @returns {boolean} whether one was
	 */
	hasWatcherWithGivenPath(): boolean;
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
	collectTimeInfoEntry(
		key: string,
		after: boolean,
		state: TimeInfoEntryState,
		stopWatcher: Watcher<FileWatcherEvents> | undefined,
		resolve: (
			key: string,
			watcher: Watcher<FileWatcherEvents>,
		) => TimeInfoEntry | undefined,
		givenPaths: boolean,
	): boolean;
	/**
	 * @param {TimeInfoEntries} fileTimestamps file timestamps
	 * @param {TimeInfoEntries} directoryTimestamps directory timestamps
	 * @returns {number} safe time
	 */
	collectTimeInfoEntries(
		fileTimestamps: TimeInfoEntries,
		directoryTimestamps: TimeInfoEntries,
	): number;
	/**
	 * Sets a known directory, counting its lowercased name when it is new.
	 * @param {string} directoryPath directory path
	 * @param {Watcher<DirectoryWatcherEvents> | boolean} value its nested watcher, or true
	 */
	setDirectoryEntry(
		directoryPath: string,
		value: Watcher<DirectoryWatcherEvents> | boolean,
	): void;
	/**
	 * Forgets a known directory and the count of its lowercased name.
	 * @param {string} directoryPath directory path
	 */
	deleteDirectoryEntry(directoryPath: string): void;
	/**
	 * @param {string} target a watched path that is not in `files`
	 * @returns {string | undefined} the file it names on a case-insensitive file system
	 */
	getFileWithOtherCase(target: string): string | undefined;
	/**
	 * @param {string} target a watched path that is not in `directories`
	 * @returns {string | undefined} the directory it names on a case-insensitive file system
	 */
	getDirectoryWithOtherCase(target: string): string | undefined;
	/**
	 * Whether a name in other casing is the known entry, as it is on a
	 * case-insensitive file system; finds that out once when unknown.
	 * @param {string} target a watched path
	 * @param {string} known a known entry whose name differs only in case
	 * @returns {boolean} true when both name the same entry
	 */
	isSameEntry(target: string, known: string): boolean;
	close(): void;
}
declare namespace DirectoryWatcher {
	export { EXISTANCE_ONLY_TIME_ENTRY };
	export { Watcher };
}
type WatcherInstance<T extends EventMap> = Watcher<T>;
declare namespace DirectoryWatcher {
	export {
		IgnoredFunction,
		EventType,
		TimeInfoEntries,
		Entry,
		ExistenceOnlyTimeEntry,
		OnlySafeTimeEntry,
		TimeInfoEntry,
		TimeInfoEntryState,
		EventMap,
		EventArguments,
		WatcherManager,
		EventSourceWatcher,
		AnyWatcher,
		FileChangeKind,
		ChangeKind,
		FileWatcherEvents,
		DirectoryWatcherEvents,
		ErrorOwner,
		InitialScanRemoved,
		SymlinkScope,
		WatchpackEvents,
		DirectoryWatcherOptions,
		WatcherInstance,
	};
}
