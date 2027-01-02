/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Alexander Akait @alexander-akait
*/
"use strict";

const path = require("path");

/** @typedef {import("./DirectoryWatcher")} DirectoryWatcher */
/** @typedef {import("./DirectoryWatcher").WatcherInstance<import("./DirectoryWatcher").FileWatcherEvents>} FileWatcher */
/** @typedef {import("./index").TimeInfoEntries} TimeInfoEntries */
/** @typedef {import("./index").Entry} Entry */
/** @typedef {import("./index").OnlySafeTimeEntry} OnlySafeTimeEntry */
/** @typedef {import("./index").ExistenceOnlyTimeEntry} ExistenceOnlyTimeEntry */
/** @typedef {Entry | OnlySafeTimeEntry | ExistenceOnlyTimeEntry | null} TimeInfoEntry */

/**
 * The value of one key while the collection is replayed for it.
 * @typedef {object} TimeInfoEntryState
 * @property {boolean} has whether the key is set
 * @property {TimeInfoEntry | undefined} value its value
 */

/**
 * One step of `DirectoryWatcher#collectTimeInfoEntries`: `after` is the part
 * after the nested directories are collected.
 * @typedef {object} TimeInfoStep
 * @property {DirectoryWatcher} watcher the directory watcher
 * @property {boolean} after whether it is the part after the nested ones
 */

/**
 * Snapshots no change has reached yet: the first change fills them and
 * marks them changed.
 * @type {Set<TimeInfoSnapshot>}
 */
const pending = new Set();

/**
 * The pending snapshots that read each directory watcher.
 * @type {Map<DirectoryWatcher, Set<TimeInfoSnapshot>>}
 */
const pendingByWatcher = new Map();

/**
 * Fills the pending snapshots a change reaches, so they keep what they
 * showed before it. Each state change `collectTimeInfoEntries` reads calls
 * it first.
 * @param {DirectoryWatcher=} watcher the directory watcher that changes, none for a change to all
 */
const beforeTimeInfoChange = (watcher) => {
	if (pending.size === 0) return;
	const snapshots =
		watcher === undefined ? pending : pendingByWatcher.get(watcher);
	if (snapshots === undefined) return;
	for (const snapshot of snapshots) snapshot.markChanged();
};

/**
 * A directory watcher may be given a path that is not normalized, while the
 * paths of its files are: this key is the same for each spelling.
 * @param {string} directory a directory
 * @returns {string} its key
 */
const directoryKey = (directory) => path.join(directory, "_");

/** @type {number[]} */
const NO_STEPS = [];

/**
 * @param {number[] | undefined} first step indexes, ascending
 * @param {number[] | undefined} second step indexes, ascending
 * @returns {number[]} the indexes of both, ascending
 */
const mergeSteps = (first, second) => {
	if (first === undefined) return second === undefined ? NO_STEPS : second;
	if (second === undefined) return first;
	/** @type {number[]} */
	const merged = [];
	let i = 0;
	let j = 0;
	while (i < first.length || j < second.length) {
		merged.push(
			j >= second.length || (i < first.length && first[i] < second[j])
				? first[i++]
				: second[j++],
		);
	}
	return merged;
};

/**
 * A `Map` of time info entries that reads one key from the directory
 * watchers on request, instead of copying them all, until it is filled.
 * @extends {Map<string, TimeInfoEntry>}
 */
class TimeInfoEntriesView extends Map {
	/**
	 * @param {TimeInfoSnapshot} snapshot the snapshot it is a view of
	 * @param {boolean} files whether it holds files, not directories
	 */
	constructor(snapshot, files) {
		super();
		this.snapshot = snapshot;
		this.files = files;
		// A Map has no own enumerable keys; Bun's structuredClone copies them
		// TODO in the next major release: drop this if Bun's structuredClone
		// skips a Map's own fields, as the HTML spec and Node do
		Object.defineProperties(this, {
			snapshot: { enumerable: false },
			files: { enumerable: false },
		});
	}

	/**
	 * @param {string} key a path
	 * @returns {TimeInfoEntry | undefined} its entry
	 */
	get(key) {
		const { snapshot } = this;
		if (!snapshot.lazy) return super.get(key);
		// every key is a path, so a Map would miss any other key
		if (typeof key !== "string") return undefined;
		if (!this.files || snapshot.isOverLookupBudget()) {
			snapshot.fill();
			return super.get(key);
		}
		return snapshot.getFileEntry(key).value;
	}

	/**
	 * @param {string} key a path
	 * @returns {boolean} whether it has an entry
	 */
	has(key) {
		const { snapshot } = this;
		if (!snapshot.lazy) return super.has(key);
		// every key is a path, so a Map would miss any other key
		if (typeof key !== "string") return false;
		if (!this.files || snapshot.isOverLookupBudget()) {
			snapshot.fill();
			return super.has(key);
		}
		return snapshot.getFileEntry(key).has;
	}

	/**
	 * @param {string} key a path
	 * @param {TimeInfoEntry} value its entry
	 * @returns {this} this
	 */
	set(key, value) {
		this.snapshot.markChanged();
		return super.set(key, value);
	}

	/**
	 * @param {string} key a path
	 * @returns {boolean} whether it had an entry
	 */
	delete(key) {
		this.snapshot.markChanged();
		return super.delete(key);
	}

	clear() {
		this.snapshot.markChanged();
		super.clear();
	}

	get size() {
		this.snapshot.fill();
		return super.size;
	}

	/**
	 * @returns {ReturnType<Map<string, TimeInfoEntry>["entries"]>} entries
	 */
	entries() {
		this.snapshot.fill();
		return super.entries();
	}

	/**
	 * @returns {ReturnType<Map<string, TimeInfoEntry>["keys"]>} keys
	 */
	keys() {
		this.snapshot.fill();
		return super.keys();
	}

	/**
	 * @returns {ReturnType<Map<string, TimeInfoEntry>["values"]>} values
	 */
	values() {
		this.snapshot.fill();
		return super.values();
	}

	/**
	 * @param {(value: TimeInfoEntry, key: string, map: Map<string, TimeInfoEntry>) => void} callback callback
	 * @param {unknown=} thisArg `this` of the callback
	 */
	forEach(callback, thisArg) {
		this.snapshot.fill();
		for (const [key, value] of super.entries()) {
			callback.call(thisArg, value, key, this);
		}
	}

	/**
	 * @returns {ReturnType<Map<string, TimeInfoEntry>["entries"]>} entries
	 */
	[Symbol.iterator]() {
		this.snapshot.fill();
		return super[Symbol.iterator]();
	}
}

/**
 * What `collectTimeInfoEntries` of some directory watchers gives, read one
 * key at a time, as a file and a directory `Map`.
 */
class TimeInfoSnapshot {
	/**
	 * @param {DirectoryWatcher[]} watchers the directory watchers, in the order they are collected
	 */
	constructor(watchers) {
		/** @type {DirectoryWatcher[]} */
		this.watchers = watchers;
		// false once filled: the maps then answer by themselves
		this.lazy = true;
		// true once a change or a write reached it: it no longer shows now
		this.changed = false;
		this.filling = false;
		/** @type {TimeInfoStep[] | undefined} */
		this.steps = undefined;
		/** @type {Map<string, number[]> | undefined} */
		this.stepsByPath = undefined;
		/**
		 * `hasWatcherWithGivenPath` of each directory watcher read so far
		 * @type {Map<DirectoryWatcher, boolean>}
		 */
		this.givenPaths = new Map();
		// lookups done, and how many fill no slower than one more; a few
		// lookups cost little whatever the number of files
		this.lookups = 0;
		this.lookupBudget = 64;
		this.fileTimeInfoEntries = new TimeInfoEntriesView(this, true);
		this.contextTimeInfoEntries = new TimeInfoEntriesView(this, false);
		pending.add(this);
		/** @type {DirectoryWatcher[]} */
		this.readWatchers = [];
		/**
		 * @param {DirectoryWatcher} watcher a directory watcher it reads
		 */
		const register = (watcher) => {
			const snapshots = pendingByWatcher.get(watcher);
			// A file watch may reach the same watcher as a nested directory.
			if (snapshots !== undefined && snapshots.has(this)) return;
			this.readWatchers.push(watcher);
			if (snapshots === undefined) {
				pendingByWatcher.set(watcher, new Set([this]));
			} else {
				snapshots.add(this);
			}
			for (const nested of watcher.getNestedTimeInfoWatchers()) {
				register(nested);
			}
		};
		for (const watcher of watchers) register(watcher);
	}

	/**
	 * Copies every entry into the maps, as `collectTimeInfoEntries` does.
	 */
	fill() {
		if (!this.lazy) return;
		this.lazy = false;
		this.steps = undefined;
		this.stepsByPath = undefined;
		this.givenPaths.clear();
		this.filling = true;
		for (const watcher of this.watchers) {
			watcher.collectTimeInfoEntries(
				this.fileTimeInfoEntries,
				this.contextTimeInfoEntries,
			);
		}
		this.filling = false;
		this.watchers = [];
	}

	/**
	 * Counts a lookup: past the budget filling costs less than more lookups.
	 * @returns {boolean} whether the lookups are over the budget
	 */
	isOverLookupBudget() {
		this.getStepsByPath();
		return ++this.lookups > this.lookupBudget;
	}

	/**
	 * Fills it and stops it from being shared, before a change or a write.
	 */
	markChanged() {
		// the writes of filling are no change
		if (this.filling) return;
		this.fill();
		this.changed = true;
		this.release();
	}

	/**
	 * Stops keeping the entries of the time it was taken, for maps no longer
	 * valid: a change no longer fills them.
	 */
	release() {
		if (!pending.delete(this)) return;
		for (const watcher of this.readWatchers) {
			const snapshots = /** @type {Set<TimeInfoSnapshot>} */ (
				pendingByWatcher.get(watcher)
			);
			snapshots.delete(this);
			if (snapshots.size === 0) pendingByWatcher.delete(watcher);
		}
		this.readWatchers = [];
	}

	/**
	 * @returns {Map<string, number[]>} the steps of each directory, in order
	 */
	getStepsByPath() {
		if (this.stepsByPath !== undefined) return this.stepsByPath;
		/** @type {TimeInfoStep[]} */
		const steps = [];
		/** @type {Map<string, number[]>} */
		const stepsByPath = new Map();
		/**
		 * @param {DirectoryWatcher} watcher a directory watcher
		 * @param {boolean} after whether it is the part after the nested ones
		 */
		const add = (watcher, after) => {
			const key = directoryKey(watcher.path);
			const list = stepsByPath.get(key);
			if (list === undefined) stepsByPath.set(key, [steps.length]);
			else list.push(steps.length);
			steps.push({ watcher, after });
			// a lookup costs about four copies of an entry
			if (!after) this.lookupBudget += watcher.files.size / 4;
		};
		/**
		 * @param {DirectoryWatcher} watcher a directory watcher
		 */
		const visit = (watcher) => {
			add(watcher, false);
			for (const nested of watcher.getNestedTimeInfoWatchers()) visit(nested);
			add(watcher, true);
		};
		for (const watcher of this.watchers) visit(watcher);
		this.steps = steps;
		this.stepsByPath = stepsByPath;
		return stepsByPath;
	}

	/**
	 * @param {string} key a file path
	 * @param {number=} lastStep the step to stop at, all by default
	 * @param {FileWatcher=} stopWatcher in the last step, the watcher to stop after
	 * @returns {TimeInfoEntryState} its entry
	 */
	getFileEntry(key, lastStep = Infinity, stopWatcher = undefined) {
		const stepsByPath = this.getStepsByPath();
		const { steps } = /** @type {{ steps: TimeInfoStep[] }} */ (this);
		// only the watchers of a path and of its directory set it
		const ownKey = directoryKey(key);
		const parentKey = directoryKey(path.dirname(key));
		const indexes = mergeSteps(
			stepsByPath.get(ownKey),
			parentKey === ownKey ? undefined : stepsByPath.get(parentKey),
		);
		/** @type {TimeInfoEntryState} */
		const state = { has: false, value: undefined };
		for (const index of indexes) {
			if (index > lastStep) break;
			const { watcher, after } = steps[index];
			let givenPaths = this.givenPaths.get(watcher);
			if (givenPaths === undefined) {
				givenPaths = watcher.hasWatcherWithGivenPath();
				this.givenPaths.set(watcher, givenPaths);
			}
			// another spelling makes this step visit every watcher there
			if (after && givenPaths) this.lookups += watcher.watchers.size / 8;
			const stopped = watcher.collectTimeInfoEntry(
				key,
				after,
				state,
				index === lastStep ? stopWatcher : undefined,
				(otherKey, watcherInStep) =>
					this.getFileEntry(otherKey, index, watcherInStep).value,
				givenPaths,
			);
			if (stopped) break;
		}
		return state;
	}
}

module.exports.TimeInfoSnapshot = TimeInfoSnapshot;
module.exports.beforeTimeInfoChange = beforeTimeInfoChange;
