/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Alexander Akait @alexander-akait
*/
"use strict";

const path = require("path");

/** @typedef {import("./DirectoryWatcher")} DirectoryWatcher */
/** @typedef {import("./DirectoryWatcher").Watcher<import("./DirectoryWatcher").FileWatcherEvents>} FileWatcher */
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
 * Snapshots no change may reach yet: the first change fills them.
 * @type {Set<TimeInfoSnapshot>}
 */
const pending = new Set();

/**
 * Fills every pending snapshot, so it keeps what it showed before a change.
 * Each state change `collectTimeInfoEntries` reads calls it first.
 */
const beforeTimeInfoChange = () => {
	if (pending.size === 0) return;
	// filling takes a snapshot out of the set, which iteration allows
	for (const snapshot of pending) snapshot.fill();
};

/**
 * @param {string} target a path
 * @returns {string} the path with the separators of this platform
 */
const withNativeSeparators = (target) =>
	path.sep === "\\" ? target.replace(/\//g, "\\") : target;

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
	}

	/**
	 * @param {string} key a path
	 * @returns {TimeInfoEntry | undefined} its entry
	 */
	get(key) {
		const { snapshot } = this;
		if (!snapshot.lazy) return super.get(key);
		if (!this.files) {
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
		if (!this.files) {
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
		this.snapshot.fill();
		return super.set(key, value);
	}

	/**
	 * @param {string} key a path
	 * @returns {boolean} whether it had an entry
	 */
	delete(key) {
		this.snapshot.fill();
		return super.delete(key);
	}

	clear() {
		this.snapshot.fill();
		super.clear();
	}

	get size() {
		this.snapshot.fill();
		return super.size;
	}

	/**
	 * @returns {MapIterator<[string, TimeInfoEntry]>} entries
	 */
	entries() {
		this.snapshot.fill();
		return super.entries();
	}

	/**
	 * @returns {MapIterator<string>} keys
	 */
	keys() {
		this.snapshot.fill();
		return super.keys();
	}

	/**
	 * @returns {MapIterator<TimeInfoEntry>} values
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
	 * @returns {MapIterator<[string, TimeInfoEntry]>} entries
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
		this.watchers = watchers;
		// false once filled or released: the maps then answer by themselves
		this.lazy = true;
		this.released = false;
		/** @type {TimeInfoStep[] | undefined} */
		this.steps = undefined;
		/** @type {Map<string, number[]> | undefined} */
		this.stepsByPath = undefined;
		this.fileTimeInfoEntries = new TimeInfoEntriesView(this, true);
		this.contextTimeInfoEntries = new TimeInfoEntriesView(this, false);
		pending.add(this);
	}

	/**
	 * Copies every entry into the maps, as `collectTimeInfoEntries` does.
	 */
	fill() {
		if (!this.lazy) return;
		this.lazy = false;
		pending.delete(this);
		this.steps = undefined;
		this.stepsByPath = undefined;
		for (const watcher of this.watchers) {
			watcher.collectTimeInfoEntries(
				this.fileTimeInfoEntries,
				this.contextTimeInfoEntries,
			);
		}
		this.watchers = [];
	}

	/**
	 * Stops keeping the entries of the time it was taken: later reads show
	 * the current ones.
	 */
	release() {
		this.released = true;
		pending.delete(this);
		this.steps = undefined;
		this.stepsByPath = undefined;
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
			const list = stepsByPath.get(watcher.path);
			if (list === undefined) stepsByPath.set(watcher.path, [steps.length]);
			else list.push(steps.length);
			steps.push({ watcher, after });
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
		// once released the directories may change: index them on each read
		if (!this.released) this.stepsByPath = stepsByPath;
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
		const nativeKey = withNativeSeparators(key);
		/** @type {number[]} */
		let indexes = [];
		for (const directory of new Set([
			key,
			path.dirname(key),
			nativeKey,
			path.dirname(nativeKey),
		])) {
			const list = stepsByPath.get(directory);
			if (list !== undefined) indexes = [...indexes, ...list];
		}
		indexes.sort((a, b) => a - b);
		/** @type {TimeInfoEntryState} */
		const state = { has: false, value: undefined };
		for (const index of indexes) {
			if (index > lastStep) break;
			const { watcher, after } = steps[index];
			const stopped = watcher.collectTimeInfoEntry(
				key,
				after,
				state,
				index === lastStep ? stopWatcher : undefined,
				(otherKey, watcherInStep) =>
					this.getFileEntry(otherKey, index, watcherInStep).value,
			);
			if (stopped) break;
		}
		return state;
	}
}

module.exports = { TimeInfoSnapshot, beforeTimeInfoChange };
