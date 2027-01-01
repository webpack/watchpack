export type DirectoryWatcher = import("./DirectoryWatcher");
export type FileWatcher = import("./DirectoryWatcher").Watcher<
	import("./DirectoryWatcher").FileWatcherEvents
>;
export type TimeInfoEntries = import("./index").TimeInfoEntries;
export type Entry = import("./index").Entry;
export type OnlySafeTimeEntry = import("./index").OnlySafeTimeEntry;
export type ExistenceOnlyTimeEntry = import("./index").ExistenceOnlyTimeEntry;
export type TimeInfoEntry =
	Entry | OnlySafeTimeEntry | ExistenceOnlyTimeEntry | null;
/**
 * The value of one key while the collection is replayed for it.
 */
export type TimeInfoEntryState = {
	/**
	 * whether the key is set
	 */
	has: boolean;
	/**
	 * its value
	 */
	value: TimeInfoEntry | undefined;
};
/**
 * One step of `DirectoryWatcher#collectTimeInfoEntries`: `after` is the part
 * after the nested directories are collected.
 */
export type TimeInfoStep = {
	/**
	 * the directory watcher
	 */
	watcher: DirectoryWatcher;
	/**
	 * whether it is the part after the nested ones
	 */
	after: boolean;
};
/**
 * What `collectTimeInfoEntries` of some directory watchers gives, read one
 * key at a time, as a file and a directory `Map`.
 */
export class TimeInfoSnapshot {
	/**
	 * @param {DirectoryWatcher[]} watchers the directory watchers, in the order they are collected
	 */
	constructor(watchers: DirectoryWatcher[]);
	watchers: import("./DirectoryWatcher")[];
	lazy: boolean;
	changed: boolean;
	filling: boolean;
	/** @type {TimeInfoStep[] | undefined} */
	steps: TimeInfoStep[] | undefined;
	/** @type {Map<string, number[]> | undefined} */
	stepsByPath: Map<string, number[]> | undefined;
	/**
	 * `hasWatcherWithGivenPath` of each directory watcher read so far
	 * @type {Map<DirectoryWatcher, boolean>}
	 */
	givenPaths: Map<DirectoryWatcher, boolean>;
	lookups: number;
	lookupBudget: number;
	fileTimeInfoEntries: TimeInfoEntriesView;
	contextTimeInfoEntries: TimeInfoEntriesView;
	/** @type {DirectoryWatcher[]} */
	readWatchers: DirectoryWatcher[];
	/**
	 * Copies every entry into the maps, as `collectTimeInfoEntries` does.
	 */
	fill(): void;
	/**
	 * Counts a lookup: past the budget filling costs less than more lookups.
	 * @returns {boolean} whether the lookups are over the budget
	 */
	isOverLookupBudget(): boolean;
	/**
	 * Fills it and stops it from being shared, before a change or a write.
	 */
	markChanged(): void;
	/**
	 * Stops keeping the entries of the time it was taken, for maps no longer
	 * valid: a change no longer fills them.
	 */
	release(): void;
	/**
	 * @returns {Map<string, number[]>} the steps of each directory, in order
	 */
	getStepsByPath(): Map<string, number[]>;
	/**
	 * @param {string} key a file path
	 * @param {number=} lastStep the step to stop at, all by default
	 * @param {FileWatcher=} stopWatcher in the last step, the watcher to stop after
	 * @returns {TimeInfoEntryState} its entry
	 */
	getFileEntry(
		key: string,
		lastStep?: number | undefined,
		stopWatcher?: FileWatcher | undefined,
	): TimeInfoEntryState;
}
/**
 * Fills the pending snapshots a change reaches, so they keep what they
 * showed before it. Each state change `collectTimeInfoEntries` reads calls
 * it first.
 * @param {DirectoryWatcher=} watcher the directory watcher that changes, none for a change to all
 */
export function beforeTimeInfoChange(
	watcher?: DirectoryWatcher | undefined,
): void;
/**
 * A `Map` of time info entries that reads one key from the directory
 * watchers on request, instead of copying them all, until it is filled.
 * @extends {Map<string, TimeInfoEntry>}
 */
declare class TimeInfoEntriesView extends Map<string, TimeInfoEntry> {
	/**
	 * @param {TimeInfoSnapshot} snapshot the snapshot it is a view of
	 * @param {boolean} files whether it holds files, not directories
	 */
	constructor(snapshot: TimeInfoSnapshot, files: boolean);
	snapshot: TimeInfoSnapshot;
	files: boolean;
	/**
	 * @param {string} key a path
	 * @param {TimeInfoEntry} value its entry
	 * @returns {this} this
	 */
	set(key: string, value: TimeInfoEntry): this;
	/**
	 * @param {(value: TimeInfoEntry, key: string, map: Map<string, TimeInfoEntry>) => void} callback callback
	 * @param {unknown=} thisArg `this` of the callback
	 */
	forEach(
		callback: (
			value: TimeInfoEntry,
			key: string,
			map: Map<string, TimeInfoEntry>,
		) => void,
		thisArg?: unknown | undefined,
	): void;
}
export {};
