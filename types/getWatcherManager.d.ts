export = getWatcherManager;
import DirectoryWatcher = require("./DirectoryWatcher");
type EventMap = import("./index").EventMap;
type DirectoryWatcherOptions =
	import("./DirectoryWatcher").DirectoryWatcherOptions;
type DirectoryWatcherEvents =
	import("./DirectoryWatcher").DirectoryWatcherEvents;
type FileWatcherEvents = import("./DirectoryWatcher").FileWatcherEvents;
type Watcher<T extends EventMap> =
	import("./DirectoryWatcher").WatcherInstance<T>;
declare class WatcherManager {
	options: DirectoryWatcher.DirectoryWatcherOptions;
	/** @type {Map<string, DirectoryWatcher>} */
	directoryWatchers: Map<string, DirectoryWatcher>;
	/**
	 * @param {DirectoryWatcherOptions=} options options
	 */
	constructor(options?: DirectoryWatcherOptions | undefined);
	/**
	 * @param {string} directory a directory
	 * @returns {DirectoryWatcher} a directory watcher
	 */
	getDirectoryWatcher(directory: string): DirectoryWatcher;
	/**
	 * @param {string} file file
	 * @param {number=} startTime start time
	 * @returns {Watcher<FileWatcherEvents> | null} watcher or null if file has no directory
	 */
	watchFile(
		file: string,
		startTime?: number | undefined,
	): Watcher<FileWatcherEvents> | null;
	/**
	 * @param {string} directory directory
	 * @param {number=} startTime start time
	 * @param {number=} depth how many levels of subdirectories are watched too, all by default
	 * @returns {Watcher<DirectoryWatcherEvents>} watcher
	 */
	watchDirectory(
		directory: string,
		startTime?: number | undefined,
		depth?: number | undefined,
	): Watcher<DirectoryWatcherEvents>;
}
type WatcherManagerInstance = WatcherManager;
declare function getWatcherManager(
	options: DirectoryWatcherOptions,
): WatcherManager;
declare namespace getWatcherManager {
	export { WatcherManager };
}
declare namespace getWatcherManager {
	export {
		EventMap,
		DirectoryWatcherOptions,
		DirectoryWatcherEvents,
		FileWatcherEvents,
		Watcher,
		WatcherManagerInstance,
	};
}
