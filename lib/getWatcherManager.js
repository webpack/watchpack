/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const path = require("path");
const DirectoryWatcher = require("./DirectoryWatcher");

/** @typedef {import("./index").EventMap} EventMap */
/** @typedef {import("./DirectoryWatcher").DirectoryWatcherOptions} DirectoryWatcherOptions */
/** @typedef {import("./DirectoryWatcher").DirectoryWatcherEvents} DirectoryWatcherEvents */
/** @typedef {import("./DirectoryWatcher").FileWatcherEvents} FileWatcherEvents */
/**
 * @template {EventMap} T
 * @typedef {import("./DirectoryWatcher").WatcherInstance<T>} Watcher
 */

const SEP = path.sep.charCodeAt(0);
const SLASH = 47; // "/"

/**
 * Drops trailing separators, so `dir/` is the same directory as `dir`, which
 * is how the watcher of its parent directory names it.
 * @param {string} target a path
 * @returns {string} the path without trailing separators
 */
const withoutTrailingSeparator = (target) => {
	let end = target.length;
	while (end > 1) {
		const cc = target.charCodeAt(end - 1);
		if (cc !== SLASH && cc !== SEP) break;
		end--;
	}
	if (end === target.length) return target;
	const trimmed = target.slice(0, end);
	// keep the separator of a root, e.g. `C:\`
	return path.parse(target).root === `${trimmed}${target[end]}`
		? target.slice(0, end + 1)
		: trimmed;
};

/**
 * Spells a path with the separators of the platform, which is how the watcher
 * of its directory names it: Windows accepts `/` too, but reports `\`.
 * @param {string} target a path
 * @returns {string} the path with native separators
 */
const withNativeSeparators = (target) =>
	path.sep === "\\" ? target.replace(/\//g, "\\") : target;

class WatcherManager {
	/**
	 * @param {DirectoryWatcherOptions=} options options
	 */
	constructor(options = {}) {
		this.options = options;
		/** @type {Map<string, DirectoryWatcher>} */
		this.directoryWatchers = new Map();
	}

	/**
	 * @param {string} directory a directory
	 * @returns {DirectoryWatcher} a directory watcher
	 */
	getDirectoryWatcher(directory) {
		const watcher = this.directoryWatchers.get(directory);
		if (watcher === undefined) {
			const newWatcher = new DirectoryWatcher(this, directory, this.options);
			this.directoryWatchers.set(directory, newWatcher);
			newWatcher.on("closed", () => {
				this.directoryWatchers.delete(directory);
			});
			return newWatcher;
		}
		return watcher;
	}

	/**
	 * @param {string} file file
	 * @param {number=} startTime start time
	 * @returns {Watcher<FileWatcherEvents> | null} watcher or null if file has no directory
	 */
	watchFile(file, startTime) {
		file = withoutTrailingSeparator(file);
		const target = withNativeSeparators(file);
		const directory = path.dirname(target);
		if (directory === target) return null;
		const watcher = this.getDirectoryWatcher(directory).watch(
			target,
			startTime,
		);
		watcher.givenPath = file;
		return watcher;
	}

	/**
	 * @param {string} directory directory
	 * @param {number=} startTime start time
	 * @param {number=} depth how many levels of subdirectories are watched too, all by default
	 * @returns {Watcher<DirectoryWatcherEvents>} watcher
	 */
	watchDirectory(directory, startTime, depth) {
		directory = withoutTrailingSeparator(directory);
		return this.getDirectoryWatcher(directory).watch(
			directory,
			startTime,
			depth,
		);
	}
}

const watcherManagers = new WeakMap();

/** @typedef {WatcherManager} WatcherManagerInstance */

/**
 * @param {DirectoryWatcherOptions} options options
 * @returns {WatcherManager} the watcher manager
 */
const getWatcherManager = (options) => {
	const watcherManager = watcherManagers.get(options);
	if (watcherManager !== undefined) return watcherManager;
	const newWatcherManager = new WatcherManager(options);
	watcherManagers.set(options, newWatcherManager);
	return newWatcherManager;
};
getWatcherManager.WatcherManager = WatcherManager;

// The assignment above gives TypeScript the type; the `module.exports.*` one
// below lets Node detect the named export for ESM `import { WatcherManager }`.
// @ts-expect-error TypeScript 7 rejects `export =` next to named exports
module.exports = getWatcherManager;
module.exports.WatcherManager = WatcherManager;
