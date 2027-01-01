export { Watcher };
export declare var batch: (fn: () => void) => void;
export { createHandleChangeEvent };
export declare var getNumberOfWatchers: () => number;
export declare var watch: (
	filePath: string,
	persistent?: boolean | undefined,
) => Watcher;
export { watcherLimit };
import { EventEmitter } from "events";
export type FSWatcher = import("fs").FSWatcher;
export type EventType = import("./index").EventType;
export type EventArguments<T extends import("./index").EventMap> =
	import("./index").EventArguments<T>;
declare const watcherLimit: number;
/**
 * @param {FSWatcher} watcher watcher
 * @param {string} filePath a file path
 * @param {(type: "rename" | "change", filename: string) => void} handleChangeEvent function to handle change
 * @returns {(type: "rename" | "change", filename: string) => void} handler of change event
 */
declare function createHandleChangeEvent(
	watcher: FSWatcher,
	filePath: string,
	handleChangeEvent: (type: "rename" | "change", filename: string) => void,
): (type: "rename" | "change", filename: string) => void;
export type WatcherSet = Set<Watcher>;
export type WatcherEvents = {
	/**
	 * change event
	 */
	change: (eventType: EventType, filename?: string) => void;
	/**
	 * error event
	 */
	error: (err: unknown) => void;
	/**
	 * rescan event, when events may have been lost
	 */
	rescan: () => void;
};
/**
 * @typedef {object} WatcherEvents
 * @property {(eventType: EventType, filename?: string) => void} change change event
 * @property {(err: unknown) => void} error error event
 * @property {() => void} rescan rescan event, when events may have been lost
 */
/**
 * @extends {EventEmitter<EventArguments<WatcherEvents>>}
 */
declare class Watcher extends EventEmitter<EventArguments<WatcherEvents>> {
	persistent: boolean;
	/**
	 * @param {boolean=} persistent false when the watcher must not keep the process running
	 */
	constructor(persistent?: boolean | undefined);
	close(): void;
}
