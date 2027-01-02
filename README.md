# watchpack

Wrapper library for directory and file watching.

[![Test](https://github.com/webpack/watchpack/actions/workflows/test.yml/badge.svg)](https://github.com/webpack/watchpack/actions/workflows/test.yml)
[![Codecov](https://codecov.io/gh/webpack/watchpack/graph/badge.svg?token=8xk2OrrxWm)](https://codecov.io/gh/webpack/watchpack)
[![Downloads](https://img.shields.io/npm/dm/watchpack.svg)](https://www.npmjs.com/package/watchpack)

- [Install](#install)
- [Quick start](#quick-start)
- [Concept](#concept)
- [Options](#options)
- [Watching: `watch()`](#watching-watch)
- [Events](#events)
- [Methods](#methods)
- [Utilities](#utilities)
- [Environment variables](#environment-variables)
- [Low-level watchers (internal)](#low-level-watchers-internal)

## Install

```sh
npm install watchpack
```

## Quick start

```js
const Watchpack = require("watchpack");

const wp = new Watchpack({ aggregateTimeout: 300, ignored: "**/node_modules" });

wp.watch({
	files: ["/project/package.json"],
	directories: ["/project/src"],
	missing: ["/project/src/generated.js"],
	startTime: Date.now() - 10000,
});

wp.on("aggregated", (changes, removals) => {
	console.log("changed:", [...changes]);
	console.log("removed:", [...removals]);
});

// later
wp.close();
```

## Concept

watchpack's high-level API doesn't map directly to OS watchers. Instead, a three-level design makes sure there is only one watcher per directory:

- The high-level API requests `DirectoryWatcher`s from a `WatcherManager`, which creates at most one `DirectoryWatcher` per directory.
- A user-facing `Watcher` is obtained from a `DirectoryWatcher` and gives a filtered view of it.
- Reference counting on the `DirectoryWatcher` and `Watcher` decides when to close them.
- The real OS watchers are created by the `DirectoryWatcher`.
- Files are never watched directly; their directory is. This keeps the number of watchers low.
- Watching can start in the past (`startTime`), so it can start after files were read without missing a change in between.
- Symlinks are not followed by default; the symlink itself is watched (see [`followSymlinks`](#followsymlinks)).

## Options

All options are optional and passed to the constructor:

```js
const wp = new Watchpack({
	aggregateTimeout: 200,
	poll: undefined,
	followSymlinks: false,
	ignored: undefined,
	ignoreInitial: true,
	alwaysStat: false,
	atomic: false,
	cwd: undefined,
	ignorePermissionErrors: undefined,
	depth: undefined,
	persistent: true,
	awaitWriteFinish: false,
});
```

| Option                                              | Type                                                                                 | Default     | Description                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------- | ----------------------------------------------------------------------- |
| [`aggregateTimeout`](#aggregatetimeout)             | `number`                                                                             | `200`       | Delay in ms after the last change before the `aggregated` event fires.  |
| [`poll`](#poll)                                     | `boolean \| number`                                                                  | `undefined` | Use polling instead of native file system events.                       |
| [`followSymlinks`](#followsymlinks)                 | `boolean`                                                                            | `false`     | Follow symlinks and watch both the link and its target.                 |
| [`ignored`](#ignored)                               | `string \| RegExp \| (string \| RegExp \| (path) => boolean)[] \| (path) => boolean` | `undefined` | Files and directories not to watch.                                     |
| [`ignoreInitial`](#ignoreinitial)                   | `boolean`                                                                            | `true`      | Set `false` to report what exists when watching starts as added.        |
| [`alwaysStat`](#alwaysstat)                         | `boolean`                                                                            | `false`     | Pass the `fs.Stats` of the changed path to `change` listeners.          |
| [`atomic`](#atomic)                                 | `boolean \| number`                                                                  | `false`     | Report a file removed and written again soon after as one change.       |
| [`cwd`](#cwd)                                       | `string`                                                                             | `undefined` | Directory that relative paths are resolved in and reported relative to. |
| [`ignorePermissionErrors`](#ignorepermissionerrors) | `boolean`                                                                            | `undefined` | `false` reports entries that cannot be read for lack of permission.     |
| [`depth`](#depth)                                   | `number`                                                                             | `undefined` | How many levels of subdirectories of a watched directory are reported.  |
| [`persistent`](#persistent)                         | `boolean`                                                                            | `true`      | Keep the process running while watching.                                |
| [`awaitWriteFinish`](#awaitwritefinish)             | `boolean \| { stabilityThreshold?: number, pollInterval?: number }`                  | `false`     | Report an added or changed file once it stops being written.            |

### `aggregateTimeout`

How long to wait, in milliseconds, after a change before emitting `aggregated`. Every further change restarts the timer, so a burst of changes results in one event.

```js
// emit "aggregated" once 1s passed without another change
const wp = new Watchpack({ aggregateTimeout: 1000 });
```

### `poll`

- `undefined` or `false` (default): use native file system events.
- `true`: poll with the default interval (about 5s).
- A number: poll with that interval in milliseconds.

Polling is useful where native events don't work, such as network file systems, some Docker volumes and WSL paths. The [`WATCHPACK_POLLING`](#environment-variables) environment variable overrides this option.

```js
// poll every second, e.g. for a network share
const wp = new Watchpack({ poll: 1000 });
```

### `followSymlinks`

- `false` (default): watches exactly the paths given, whether they are real files or symlinks. Use this when symlinks are already resolved.
- `true`: also follows symlinks and watches their targets, so changes to the target are noticed. This costs some performance. Which path the events report depends on what was watched:
  - a path in `directories` that is itself a symlink: `change` reports the target's real path, `aggregated` the watched directory;
  - a symlink inside a watched directory (`/project/src/link` pointing to `/other`): `change` reports the path through the link, such as `/project/src/link/foo`, and `aggregated` the watched directory;
  - a file passed in `files` through a symlink: both report the path you passed.

```js
// node_modules/my-lib is a symlink to ../packages/my-lib
const wp = new Watchpack({ followSymlinks: true });
wp.watch({ directories: ["/project/node_modules/my-lib"] });
// a change to /project/packages/my-lib/index.js emits
// "change" with /project/packages/my-lib/index.js and
// "aggregated" with /project/node_modules/my-lib

wp.watch({ files: ["/project/node_modules/my-lib/index.js"] });
// the same change emits "change" and "aggregated" with
// /project/node_modules/my-lib/index.js
```

### `ignored`

Paths that are not watched. A glob also matches everything inside a matching directory: `**/cache` ignores `/project/cache/file` too. A regular expression or function is tested against each path on its own, so it has to match the paths inside the directory as well (`/\/cache(\/|$)/` instead of `/\/cache$/`). Otherwise a file inside the directory that is passed to `watch()` explicitly is still watched.

- A string is a glob pattern (`**`, `*`, `?`, `{a,b}` and `[...]` are supported).
- A `RegExp` is tested against the path.
- An array may mix globs, regular expressions and functions; a path any of them matches is ignored.
- A function receives the path and returns `true` to ignore it.

For globs and regular expressions, path separators are normalized to `/` first, also on Windows. A function receives the path as it is.

```js
// a glob
new Watchpack({ ignored: "**/node_modules" });

// several globs
new Watchpack({ ignored: ["**/node_modules", "**/.git"] });

// a regular expression
new Watchpack({ ignored: /\.(log|tmp)$/ });

// globs and regular expressions together
new Watchpack({ ignored: ["**/dist", /\.swp$/] });

// globs, regular expressions and functions together
new Watchpack({
	ignored: ["**/dist", /\.swp$/, (filePath) => filePath.endsWith(".lock")],
});

// a function
new Watchpack({
	ignored: (filePath) => filePath.includes(`${require("path").sep}cache`),
});
```

### `ignoreInitial`

```js
const wp = new Watchpack({ ignoreInitial: false });
wp.on("change", (filePath, mtime, explanation, kind) => {
	// first every file and directory that exists, as "add" and "add-dir",
	// then the changes made while watching
});
wp.on("ready", () => {
	// every existing file and directory has been reported
});
wp.watch(["/project/src"]);
```

By default, watchpack reports only what changes after watching starts. With `ignoreInitial: false`, the initial scan reports every watched directory that exists and every directory inside it as `add-dir`, the watched directory first, every file inside them as `add`, and every watched file as `add`, before [`ready`](#ready), like chokidar's default. It is the same as passing `startTime: 0` to `watch()`; a `startTime` passed to `watch()` takes precedence. A later `watch()` call reports only the paths it adds.

### `alwaysStat`

```js
const wp = new Watchpack({ alwaysStat: true });
wp.on("change", (filePath, mtime, explanation, kind, stats) => {
	if (stats) console.log(`${filePath}: ${stats.size} bytes`);
});
```

With `alwaysStat: true`, the [`change`](#change) event gets a fifth argument: the `fs.Stats` of the changed file or directory, read with `fs.statSync` when the event is emitted, so a symlink gives the stats of its target. It is `undefined` for a removal (`unlink`, `unlink-dir`) and when the path is gone by then. Each event costs one `stat` call, so leave it off unless the stats are needed.

### `atomic`

Some editors save a file by removing it and writing it again. With `atomic`, a file that comes back within a short delay is reported as one `change` (kind `change`) instead of an `unlink` or `remove` followed by an `add`. `true` waits 100 ms, a number sets the delay in ms. A removal is reported once the delay has passed, so with this option removals are reported that much later.

It applies to files, not directories, and has the same name as chokidar's option. Chokidar turns it on by default. Watchpack does not, so that existing code keeps getting removals right away.

```js
// a file removed and written again within 100 ms is changed
new Watchpack({ atomic: true });

// wait up to 300 ms
new Watchpack({ atomic: 300 });
```

### `cwd`

Relative paths passed to `watch()` are resolved in this directory, and paths in events are reported relative to it. The option has the same name as chokidar's option. It covers:

- the `file` of `change` and `remove` events
- the sets of the `aggregated` event and of `getAggregated()`

A relative `cwd` is resolved in the process working directory. The time info methods keep absolute paths. `ignored` is tested against absolute paths too.

```js
const wp = new Watchpack({ cwd: "/project" });
wp.on("change", (file) => {
	// "src/index.js"
});
wp.watch({ directories: ["src"] });
```

### `ignorePermissionErrors`

When a scan or a check of a changed entry cannot read a file or directory for lack of permission (`EACCES`), the entry is handled as missing. By default, nothing else is reported for it.

With `ignorePermissionErrors: false`, such an `EACCES` error is also emitted as an [`error`](#error) event. Without an `error` listener, it is logged. The entry is still handled as missing. Entries matched by [`ignored`](#ignored) are not reported. A `Watchpack` instance that starts watching such an entry, or its directory, after the error was found gets it too, once; an entry that can be read again or is gone no longer counts.

An error of the native watcher itself, e.g. when a watched directory cannot be watched, is reported as an `error` event whatever this option says, as before.

`EPERM` is not reported, because Windows also gives it for a directory that was removed.

The option has the same name as chokidar's option. Chokidar reports these errors by default; Watchpack keeps ignoring them unless the option is `false`.

```js
const wp = new Watchpack({ ignorePermissionErrors: false });
wp.on("error", (err) => {
	// EACCES: permission denied, scandir '/project/private'
});
```

### `depth`

How many levels of subdirectories of a directory passed to `watch()` are reported:

- `0` reports the directory's own entries: its files, and its subdirectories as `add-dir` and `unlink-dir`.
- `1` also reports the entries of those subdirectories, and so on.
- Without the option, every level is reported.

Like chokidar, watchpack does not watch subdirectories below that depth, so they cost no watchers, and the time info methods do not include their entries. A change below that depth emits no `change` event and does not put the watched directory in the `aggregated` sets, also when the subdirectory is watched because it is passed to `watch()` itself. The option has the same name as chokidar's option.

```js
// report /project/src/index.js, but not /project/src/utils/path.js
const wp = new Watchpack({ depth: 0 });
wp.watch({ directories: ["/project/src"] });
```

### `persistent`

- `true` (default): watching keeps the Node.js process running, like a server.
- `false`: watching does not keep the process running. It exits once nothing else is left to do, without waiting for pending events, like chokidar's `persistent: false`. Use this for a watcher that only runs alongside other work, such as a build that also watches its config.

Other Watchpack instances can watch the same directory: the process keeps running while any of them is persistent. Native watching needs Node.js 14.3 or later for this; on older versions only polling stops keeping the process running.

```js
const wp = new Watchpack({ persistent: false });
wp.watch({ directories: ["/project/config"] });
// the process exits when the rest of the program is done
```

### `awaitWriteFinish`

A large file is written in several parts, and each part can be reported as a change. With `awaitWriteFinish`, an added or changed file is reported once its size and mtime have not changed for `stabilityThreshold` ms (default `2000`). They are checked every `pollInterval` ms (default `100`). `true` uses both defaults; an option left out takes its default, and `0` is a valid setting.

- The `change` event and the `aggregated` event come that much later.
- A file removed before it was written completely is not reported at all.
- Removals and directories are reported right away.
- `pause()` and `close()` record the files still being waited on at once, so `getAggregated()` has them.
- The change carries the newest mtime seen while waiting.
- A symlink is checked itself unless `followSymlinks` is set, so a dangling link is reported too.
- With `atomic`, a file removed and written again is waited on as one change.

It has the same name and options as chokidar's option.

```js
// report a file once it has not changed for 2 s
new Watchpack({ awaitWriteFinish: true });

// once it has not changed for 500 ms, checked every 50 ms
new Watchpack({
	awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 50 },
});
```

## Watching: `watch()`

```js
wp.watch({ files, directories, missing, startTime });
```

Starts watching. Each call replaces what the previous call watched; watchers that are still needed are reused.

| Property      | Type               | Description                                                                                                                                                                                                        |
| ------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `files`       | `Iterable<string>` | Files whose content and existence are tracked. A directory listed here is tracked only for existence and timestamp changes, not its content. Expected to exist: a `remove` event is emitted when one is not found. |
| `directories` | `Iterable<string>` | Directories whose content, the content of their subdirectories, and their existence are tracked. Expected to exist: a `remove` event is emitted when one is not found.                                             |
| `missing`     | `Iterable<string>` | Files or directories that are expected not to exist. Only their existence is tracked: a `change` event is emitted when one appears. No `remove` event is emitted when one is not found at the start.               |
| `startTime`   | `number`           | Optional. A timestamp in ms. Changes made after this time but before watching started are reported too.                                                                                                            |

All paths must be absolute, unless the [`cwd`](#cwd) option is set.

```js
const fs = require("fs");

const startTime = Date.now();
const config = fs.readFileSync("/project/config.json", "utf8");
// ... time passes while the config is processed ...

// a change made to config.json after `startTime` is still reported
wp.watch({ files: ["/project/config.json"], startTime });
```

```js
// a file that may be created later, e.g. an optional override
wp.watch({ missing: ["/project/config.local.json"] });
wp.on("change", (filePath) => {
	// called when /project/config.local.json appears
});
```

The older form `wp.watch(files, directories, startTime)` is still supported.

### Plain paths

```js
wp.watch(paths, { startTime });
```

`paths` is one path or a list of them. Each is watched as what it is when `watch()` runs: a directory as `directories`, a file as `files`, and a path that does not exist yet as `missing`. `startTime` is optional, as above.

```js
wp.watch(["/project/src", "/project/package.json", "/project/.env"]);
// /project/src          -> a directory: its content is watched
// /project/package.json -> a file
// /project/.env         -> missing: reported once it is created
```

## Changing what is watched: `add()`, `remove()`, `getWatched()`

`watch()` replaces everything that is watched. To watch more paths, or fewer, and keep the others as they are:

```js
const wp = new Watchpack({ aggregateTimeout: 200 });
wp.watch({
	files: ["/project/src/index.js"],
	directories: ["/project/src/components"],
});

wp.add("/project/src/utils"); // one path or a list, each watched as what it is
wp.add({ files: ["/project/config.json"], missing: ["/project/.env"] });
wp.add("/project/public", { startTime: 0 }); // with a start time of its own

wp.remove("/project/src/utils"); // one path or a list
wp.remove({ files: ["/project/config.json"] });

wp.getWatched();
// {
//   files: ["/project/src/index.js"],
//   directories: ["/project/src/components", "/project/public"],
//   missing: ["/project/.env"]
// }
```

- `add()` takes what `watch()` takes. A path that is watched already stays as it is: it is not scanned again and reports nothing again. Changes to the paths it adds are reported since the `startTime` of the last `watch()` call, unless it is given another one. It emits [`ready`](#ready) once their scans are done.
- `remove()` takes paths, or `{ files, directories, missing }`, and stops watching them, whatever they are watched as. A path that is not watched is left alone.
- `getWatched()` returns the watched paths as `watch()` takes them, so `wp.watch(wp.getWatched())` changes nothing. Ignored paths are not watched, and are not in it. With [`cwd`](#cwd), all three take and return paths relative to it.
- `add()` and `remove()` return the instance: `wp.add("a").remove("b")`.

## Events

### `change`

```js
wp.on("change", (filePath, mtime, explanation, kind) => {
	// filePath: the changed file or directory
	// mtime: its last modification time, or null if it was removed inside a watched directory
	// explanation: how the change was detected, e.g. "change", "rename" or "scan (file)"
	// kind: what happened, see the table below
	if (kind === "add" || kind === "unlink") rebuildFileList();
});
```

Emitted for every change to a watched file, to anything inside a watched directory, or when a missing item appears.

`kind` tells what happened to `filePath`:

| `kind`       | Meaning                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `add`        | a watched file, or a path in `missing` (file or directory), appeared: created or moved in       |
| `add-dir`    | a directory appeared inside a watched directory, or a watched directory appeared again          |
| `change`     | a file or directory that already existed changed, e.g. a watched directory changed before watch |
| `unlink`     | a file inside a watched directory was removed (`mtime` is `null`)                               |
| `unlink-dir` | a directory inside a watched directory was removed (`mtime` is `null`)                          |

What a few everyday operations produce, watching the directory `src` and the file `config.json` (from a real run on Linux):

```text
operation                          event       filePath                   kind
---------------------------------  ----------  -------------------------  ----------
touch src/app.js                   change      src/app.js                 add
echo 1 > src/app.js                change      src/app.js                 change
mkdir src/components               change      src/components             add-dir
touch src/components/Button.js     change      src/components/Button.js   add
mv src/app.js src/main.js          change      src/app.js                 unlink
                                   change      src/main.js                add
rm -r src/utils                    change      src/utils/math.js          unlink
                                   change      src/utils                  unlink-dir
touch config.json                  change      config.json                add
rm config.json                     remove      config.json                -
```

A rename is a `unlink` of the old path and an `add` of the new one. A directory that appears brings its content with it: `mkdir -p src/a/b && touch src/a/b/c.js`, or moving a directory in, reports `add-dir` for each directory and `add` for each file inside, however old they are. Each step above is also followed by one `aggregated` event with `src` or `config.json` in it.

The removal of a watched path itself is the [`remove`](#remove) event, not a `change`. With a [`startTime`](#watching-watch) in the past, the initial scan reports files that changed after it as `add`: watchpack has no earlier state to tell a new file from a modified one.

### `remove`

```js
wp.on("remove", (filePath, explanation) => {
	// filePath: the removed file or directory
	// explanation: how the removal was detected
});
```

Emitted when a watched file or directory is removed. A watched path that does not exist when watching starts is reported once with `remove` too, before [`ready`](#ready), unless `startTime` is later than the scan.

```js
const configPath = "/project/webpack.config.js";

wp.on("remove", (filePath) => {
	if (filePath === configPath) console.warn("config removed, using defaults");
});
wp.on("change", (filePath) => {
	if (filePath === configPath) reloadConfig();
});
wp.watch({ files: [configPath] });
```

### `aggregated`

```js
wp.on("aggregated", (changes, removals) => {
	// changes: Set of watched paths that changed
	// removals: Set of watched paths that were removed
	// watchpack gives up ownership of these Sets
	for (const watchedPath of changes) invalidate(watchedPath);
});
```

Emitted after [`aggregateTimeout`](#aggregatetimeout) ms without another change. The Sets hold the paths passed to `watch()`, not the files inside them: a change to `/project/src/index.js` in the watched directory `/project/src` adds `/project/src`. Use the `change` event to get the individual files. A path is in only one of the two Sets: the later event wins.

### `ready`

```js
wp.on("ready", () => {
	// every path of the last watch() or add() call has been scanned
	const entries = wp.getTimeInfoEntries(); // complete now
	console.log(`watching ${entries.size} files and directories`);
});
wp.watch({ directories: ["/project/src"] });
```

Emitted once the initial scans of a `watch()` or `add()` call are done, including the subdirectories of watched directories and, with [`followSymlinks`](#options), the directories their symlinks point to. Changes found by those scans are emitted before it. It fires after every `watch()` or `add()` call, but only for the latest one: a call made before the previous one was ready replaces it. It is always emitted asynchronously, so a listener added right after `watch()` still receives it. It is not emitted while paused or after `close()`.

Wait for it before reading the time info:

```js
const ready = new Promise((resolve) => {
	wp.once("ready", resolve);
});
wp.watch({ directories: ["/project/src"] });
await ready;
const entries = wp.getTimeInfoEntries();
```

### `error`

```js
wp.on("error", (err) => {
	console.warn(`watching failed: ${err.message}`);
});
```

Emitted when watching or scanning a directory fails, for an error watchpack does not handle itself. Without an `error` listener, such errors are logged with `console.error` as before, and never thrown. Errors that watchpack expects stay silent: entries that cannot be read (`EPERM`, `EACCES`) and directories that are removed. A directory used by several `Watchpack` instances emits the error on each of them, once. On reaching the limit of the system for watchers (`EMFILE`, `ENOSPC`), watchpack polls the directories it cannot watch and logs that once, rather than emitting it.

### Reading events with `for await`

`Watchpack` is an `EventEmitter`, so Node's [`events.on()`](https://nodejs.org/api/events.html#eventsonemitter-eventname-options) turns any event into an async iterator. Each iteration yields the event's arguments as an array. `events.on()` needs Node.js 12.16+ on 12.x, or 13.6+; the `signal` option and the global `AbortController` used below need Node.js 15.4+.

```js
const { on } = require("events");
const Watchpack = require("watchpack");

async function logChanges(wp, signal) {
	try {
		for await (const [changes, removals] of on(wp, "aggregated", { signal })) {
			console.log("changed:", [...changes], "removed:", [...removals]);
		}
	} catch (err) {
		if (err.name !== "AbortError") throw err;
	} finally {
		wp.close();
	}
}

const wp = new Watchpack();
wp.watch({ files: ["/project/src/index.js"], startTime: Date.now() });

const ac = new AbortController();
logChanges(wp, ac.signal);

// stop on Ctrl+C
process.on("SIGINT", () => ac.abort());
```

Leaving the loop with `ac.abort()` or `break` stops listening, but the watchers keep running until `wp.close()`. Events that fire while the loop body runs are queued and delivered on the next iterations; events still queued when the loop ends are dropped.

### Examples

#### Keep a list of files up to date

`ready` gives the files that exist, `kind` tells how the list changes afterwards:

```js
const path = require("path");
const Watchpack = require("watchpack");

const files = new Set();
const wp = new Watchpack({});

wp.on("ready", () => {
	// files have a timestamp, directories do not
	for (const [filePath, entry] of wp.getTimeInfoEntries()) {
		if (entry && entry.timestamp) files.add(filePath);
	}
	console.log(`${files.size} files`);
});

wp.on("change", (filePath, mtime, explanation, kind) => {
	if (kind === "add") {
		files.add(filePath);
	} else if (kind === "unlink") {
		files.delete(filePath);
	} else if (kind === "unlink-dir") {
		// whatever is left below the removed directory
		for (const file of files) {
			if (file.startsWith(filePath + path.sep)) files.delete(file);
		}
	}
});

wp.watch({ directories: ["/project/src"] });
```

#### A dev server: reload, rebuild routes, restart

Edits only need a reload, but files that come and go change the routes, and a new config needs a restart:

```js
const wp = new Watchpack({ aggregateTimeout: 300 });
const configPath = "/project/server.config.js";

wp.on("change", (filePath, mtime, explanation, kind) => {
	if (filePath === configPath) {
		restartServer();
	} else if (kind === "change") {
		reloadBrowser(filePath);
	} else {
		// add, add-dir, unlink or unlink-dir
		rebuildRoutes();
	}
});

wp.once("ready", () => {
	startServer();
});

wp.watch({ files: [configPath], directories: ["/project/pages"] });
```

#### Log everything, chokidar style

```js
wp.on("change", (filePath, mtime, explanation, kind) => {
	console.log(`${kind} ${filePath}`); // e.g. "add-dir /project/src/components"
});
wp.on("remove", (filePath) => {
	console.log(`remove ${filePath}`);
});
wp.on("ready", () => {
	console.log("ready");
});
```

#### Only what changed while the process was down

With a `startTime`, the initial scan reports what changed since then, before `ready`:

```js
const lastRun = Number(fs.readFileSync(".last-run", "utf8"));
const changedSinceLastRun = [];
// before the scans: a change during them is reported again next time,
// rather than lost
const thisRun = Date.now();

wp.on("change", (filePath) => {
	changedSinceLastRun.push(filePath);
});
wp.once("ready", () => {
	console.log("changed while stopped:", changedSinceLastRun);
	fs.writeFileSync(".last-run", String(thisRun));
});
wp.watch({ directories: ["/project/src"], startTime: lastRun });
```

## Methods

### `pause()`

Stops emitting events but keeps the watchers open. Changes are still collected and can be read with [`getAggregated()`](#getaggregated). The next `watch()` call reuses the open watchers.

```js
wp.pause();
// ... a build runs, files change ...
const { changes, removals } = wp.getAggregated();
wp.watch({ files, directories, missing });
```

### `close()`

Stops emitting events and closes all watchers.

```js
process.on("SIGINT", () => wp.close());
```

### `getAggregated()`

Returns `{ changes, removals }`, the changes collected since the last `aggregated` event, and clears them. The next `aggregated` event fires only for later changes. Works while paused.

```js
const { changes, removals } = wp.getAggregated();
```

### `getTimeInfoEntries(options?)`

Returns a `Map` from absolute path to time info for every known file and directory, including those inside watched directories that were not listed directly.

```js
const entries = wp.getTimeInfoEntries();
const info = entries.get("/project/src/index.js");
// { safeTime, timestamp, accuracy } for an existing file,
// null for a watched file that does not exist,
// undefined for a path watchpack knows nothing about
```

Entries appear once the initial scan of the containing directory is done. Right after `watch()`, a watched file can still be `undefined`, even if it exists, and a missing one turns `null` only after the scan. Wait for the [`ready`](#ready) event to read complete entries; neither the first `change` event nor a short wait guarantees it, as the scan can report one file before it reaches the next.

- `safeTime`: a point in time before which all changes to the file happened.
- `timestamp`: the file's `mtime`. Present for files only.

With `{ lazy: true }`, it gives the same two `Map`s as `collectTimeInfoEntries()`, but reads a file entry only when you ask for it with `get` or `has`. Use it when you read a few entries of many: it skips copying all of them. Reading the directory map, `size`, iterating, writing or a file change before you are done copies all entries, as `collectTimeInfoEntries()` does. The maps show the entries of the time of the call. The next `watch()` or `close()` copies the entries not read yet, so the maps keep them; call it again for the entries after those. A call with no change since the last one gives the same maps. `structuredClone` copies only the entries copied so far, so read `size` first to clone all of them.

```js
const { fileTimeInfoEntries, contextTimeInfoEntries } = wp.getTimeInfoEntries({
	lazy: true,
});
const entry = fileTimeInfoEntries.get(filePath);
```

### `collectTimeInfoEntries(fileInfoEntries, directoryInfoEntries)`

Like `getTimeInfoEntries()`, but adds the entries for files and directories to two `Map`s you pass in.

```js
const files = new Map();
const directories = new Map();
wp.collectTimeInfoEntries(files, directories);
```

### `getTimes()` (deprecated)

Returns an object from absolute path to the change time (a number) for all known files. Use `getTimeInfoEntries()` instead.

```js
const times = wp.getTimes();
```

## Utilities

### `Watchpack.util.globToRegExp(glob)`

Returns the regular expression source watchpack uses for a glob in [`ignored`](#ignored). The source has no `^` or `$` anchors.

```js
const Watchpack = require("watchpack");

const source = Watchpack.util.globToRegExp("**/*.js");
const regexp = new RegExp(`^${source}$`);
regexp.test("src/index.js"); // true
```

## Environment variables

| Variable                              | Description                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WATCHPACK_POLLING`                   | Turns polling on, overriding the [`poll`](#poll) option: `true` polls with the default interval, a number sets the interval in ms. When it is unset or `false`, the `poll` option applies.                                                                                                       |
| `WATCHPACK_RETRIES`                   | How many times `fs.lstat` is retried when it fails with `EBUSY` (default `3`). On Windows, antivirus scanners, indexers and editors briefly lock files; without retries watchpack would report a false `remove`. Set to `0` or `false` to turn retries off.                                      |
| `WATCHPACK_WATCHER_LIMIT`             | macOS and Windows only: the number of OS watchers watchpack opens before it combines them into recursive watchers. Defaults to `20` on macOS and `10000` on Windows. Linux ignores it: there every watched directory has its own watcher, limited by the system (`fs.inotify.max_user_watches`). |
| `WATCHPACK_RECURSIVE_WATCHER_LOGGING` | When set, logs to stderr how recursive watchers dispatch events. For debugging.                                                                                                                                                                                                                  |
| `WATCHPACK_RESCAN_ON_RESTART`         | When set, directories are rescanned after the shared event stream restarts, so events lost during the restart are found. Always on for macOS.                                                                                                                                                    |
| `WATCHPACK_RESCAN_DELAY`              | Delay in ms before that rescan (default `200`).                                                                                                                                                                                                                                                  |

```sh
# poll every 500ms, e.g. inside a Docker container
WATCHPACK_POLLING=500 npx webpack --watch
```

## Low-level watchers (internal)

`Watchpack` is built on per-directory watchers. They can be used directly, but they are internal: their API may change in any release, without a major version. Prefer the `Watchpack` class: its [`change`](#change) event passes the same change kinds, and its [`ready`](#ready) event is built on `whenReady`.

```js
const path = require("path");
const getWatcherManager = require("watchpack/lib/getWatcherManager");

// one manager per options object; `ignored` must be a function here
const watcherManager = getWatcherManager({});

// a directory and everything inside it
const watcher = watcherManager.watchDirectory("/project/src");

watcher.on("change", (filePath, mtime, explanation, initial, kind) => {
	// kind: "add", "add-dir", "change", "unlink" or "unlink-dir"
	// mtime is null for "unlink" and "unlink-dir"
	console.log(kind, filePath);
});

// called once the initial scan of the directory, and of the
// subdirectories watched then, is done
watcher.directoryWatcher.whenReady(() => {
	console.log("ready");
});

// a single file
const fileWatcher = watcherManager.watchFile(
	path.join("/project/src", "index.js"),
);

fileWatcher.on("change", (mtime, explanation, initial, kind) => {
	// kind: "add" when the file appeared, "change" otherwise
});
fileWatcher.on("remove", (explanation) => {});

// later
watcher.close();
fileWatcher.close();
```

### Change kinds

The last argument of `change` is the same `kind` as in the [`change`](#change) event of `Watchpack`. File watchers only get `add` and `change`; their removal is the `remove` event.

Entries found by the initial scan are reported only when they changed after the watcher's start time (the second argument of `watchDirectory()` and `watchFile()`).

### `whenReady(callback)`

`directoryWatcher.whenReady(callback)` calls back once:

- the initial scan of the directory is done, and
- the initial scans of the subdirectories watched at that point are done.

It also calls back when the directory does not exist or when the watcher is closed first. When the watcher is already ready, it calls back right away.
