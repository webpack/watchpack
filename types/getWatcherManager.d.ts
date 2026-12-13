declare namespace _exports {
    export { EventMap, DirectoryWatcherOptions, DirectoryWatcherEvents, FileWatcherEvents, Watcher };
}
declare function _exports(options: DirectoryWatcherOptions): WatcherManager;
declare namespace _exports {
    export { WatcherManager };
}
export = _exports;
type EventMap = import("./index").EventMap;
type DirectoryWatcherOptions = import("./DirectoryWatcher").DirectoryWatcherOptions;
type DirectoryWatcherEvents = import("./DirectoryWatcher").DirectoryWatcherEvents;
type FileWatcherEvents = import("./DirectoryWatcher").FileWatcherEvents;
type Watcher<T extends EventMap> = import("./DirectoryWatcher").Watcher<T>;
declare class WatcherManager {
    /**
     * @param {DirectoryWatcherOptions=} options options
     */
    constructor(options?: DirectoryWatcherOptions | undefined);
    options: DirectoryWatcher.DirectoryWatcherOptions;
    /** @type {Map<string, DirectoryWatcher>} */
    directoryWatchers: Map<string, DirectoryWatcher>;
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
    watchFile(file: string, startTime?: number | undefined): Watcher<FileWatcherEvents> | null;
    /**
     * @param {string} directory directory
     * @param {number=} startTime start time
     * @param {number=} depth how many levels of subdirectories are watched too, all by default
     * @returns {Watcher<DirectoryWatcherEvents>} watcher
     */
    watchDirectory(directory: string, startTime?: number | undefined, depth?: number | undefined): Watcher<DirectoryWatcherEvents>;
}
import DirectoryWatcher = require("./DirectoryWatcher");
