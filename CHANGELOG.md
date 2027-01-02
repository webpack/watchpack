# watchpack

## 2.9.3

### Patch Changes

- Let Bun clone lazy time info maps with `structuredClone`. (by [@alexander-akait](https://github.com/alexander-akait) in [#439](https://github.com/webpack/watchpack/pull/439))

## 2.9.2

### Patch Changes

- Keep the entries of lazy time info maps after the next `watch()` or `close()`. (by [@alexander-akait](https://github.com/alexander-akait) in [#437](https://github.com/webpack/watchpack/pull/437))

## 2.9.1

### Patch Changes

- Generate the type declarations with TypeScript 7; they still work with TypeScript 5 and 6. (by [@alexander-akait](https://github.com/alexander-akait) in [#434](https://github.com/webpack/watchpack/pull/434))

## 2.9.0

### Minor Changes

- Add `getTimeInfoEntries({ lazy: true })`, which gives the entries of `collectTimeInfoEntries` as maps that read a file entry only when it is asked for, until a change, a directory read, `size` or iteration copies them all. (by [@alexander-akait](https://github.com/alexander-akait) in [#433](https://github.com/webpack/watchpack/pull/433))

### Patch Changes

- Stop reporting files and directories created shortly before `startTime` when their mtime falls on a whole second, and removals from before `startTime` when a later poll finished at it. (by [@alexander-akait](https://github.com/alexander-akait) in [#430](https://github.com/webpack/watchpack/pull/430))

- Keep global and sticky ignored regular expressions independent of lastIndex. (by [@alexander-akait](https://github.com/alexander-akait) in [#427](https://github.com/webpack/watchpack/pull/427))

- Watch files, missing paths and directories created later when their path is given with forward slashes on Windows. (by [@alexander-akait](https://github.com/alexander-akait) in [#428](https://github.com/webpack/watchpack/pull/428))

## 2.8.1

### Patch Changes

- Report the removal of a watched file that disappears between `readdir` and `lstat` during the initial scan. (by [@stormslowly](https://github.com/stormslowly) in [#418](https://github.com/webpack/watchpack/pull/418))

- Avoid stale and duplicate initial removal notifications, and invalidate watched directories when a followed symlink's file target is deleted or recreated. (by [@alexander-akait](https://github.com/alexander-akait) in [#419](https://github.com/webpack/watchpack/pull/419))

## 2.8.0

### Minor Changes

- An `ignored` array may also hold functions, next to globs and regular expressions: a path any of them matches is ignored. (by [@alexander-akait](https://github.com/alexander-akait) in [#414](https://github.com/webpack/watchpack/pull/414))

## 2.7.0

### Minor Changes

- Add `add()`, `remove()` and `getWatched()`. `add()` watches more paths and keeps the others, `remove()` stops watching some paths, and `getWatched()` returns the watched paths as `watch()` takes them. (by [@alexander-akait](https://github.com/alexander-akait) in [#413](https://github.com/webpack/watchpack/pull/413))

- New `alwaysStat` option: the `change` event gets the `fs.Stats` of the changed path as fifth argument, like chokidar's `alwaysStat`. (by [@alexander-akait](https://github.com/alexander-akait) in [#400](https://github.com/webpack/watchpack/pull/400))

- New `atomic` option: a file removed and written again within the delay (100 ms with `true`) is reported as one change instead of a removal and an addition, like chokidar's `atomic`. (by [@alexander-akait](https://github.com/alexander-akait) in [#401](https://github.com/webpack/watchpack/pull/401))

- New `awaitWriteFinish` option: an added or changed file is reported once its size and mtime stop changing for `stabilityThreshold` ms, like chokidar's `awaitWriteFinish`. (by [@alexander-akait](https://github.com/alexander-akait) in [#402](https://github.com/webpack/watchpack/pull/402))

- New `cwd` option: relative paths passed to `watch()` are resolved in it, and paths in events are reported relative to it, like chokidar's `cwd`. (by [@alexander-akait](https://github.com/alexander-akait) in [#403](https://github.com/webpack/watchpack/pull/403))

- New `depth` option: changes deeper than that many levels of subdirectories of a watched directory are not reported, like chokidar's `depth`. (by [@alexander-akait](https://github.com/alexander-akait) in [#405](https://github.com/webpack/watchpack/pull/405))

- Watchpack emits an `error` event for the watcher and scan errors it used to only log. Without an `error` listener, they are still logged. (by [@alexander-akait](https://github.com/alexander-akait) in [#398](https://github.com/webpack/watchpack/pull/398))

- New `ignoreInitial` option: with `ignoreInitial: false`, what exists when watching starts is reported as added before `ready`, like chokidar's default. (by [@alexander-akait](https://github.com/alexander-akait) in [#399](https://github.com/webpack/watchpack/pull/399))

- New `ignorePermissionErrors` option: with `false`, an entry that cannot be read for lack of permission (`EACCES`) is reported as an `error` event, like chokidar's `ignorePermissionErrors: false`. (by [@alexander-akait](https://github.com/alexander-akait) in [#404](https://github.com/webpack/watchpack/pull/404))

- feat: the `change` event of `Watchpack` passes a fourth argument, `kind`: `"add"`, `"add-dir"`, `"change"`, `"unlink"` or `"unlink-dir"`. A new `ready` event fires once the initial scans of a `watch()` call are done, so `getTimeInfoEntries()` is complete when it fires. (by [@alexander-akait](https://github.com/alexander-akait) in [#392](https://github.com/webpack/watchpack/pull/392))

- New `persistent` option: with `persistent: false`, watching does not keep the process running, like chokidar's `persistent: false`. (by [@alexander-akait](https://github.com/alexander-akait) in [#406](https://github.com/webpack/watchpack/pull/406))

- `watch()` accepts plain paths, one or a list, and watches each as the file, directory or missing path it is when `watch()` runs. (by [@alexander-akait](https://github.com/alexander-akait) in [#394](https://github.com/webpack/watchpack/pull/394))

### Patch Changes

- fix: DirectoryWatcher runs rescans requested mid-scan, keeps watching a replaced directory, reports the removal of a watched directory, keeps NFD names on Linux, tracks entries that change between file and directory, routes removals by exact name when names differ only in case, bounds the removals it remembers, reports a missing directory as missing in time info, counts subdirectories for outdated-on-attach, and with `followSymlinks` follows links created while watching, stops at symlink cycles, and stops watching the targets of removed links. (by [@alexander-akait](https://github.com/alexander-akait) in [#385](https://github.com/webpack/watchpack/pull/385))

- perf: DirectoryWatcher stats scanned entries synchronously instead of one async `lstat` each, cutting the CPU of initial scans and of polling. Scans yield to the event loop after 5 ms shared by all scans in a turn, and go back to async stats when a stat takes 0.5 ms or more (network mounts, cold disks), and to the async retry on `EBUSY`. Scans also build entry paths without normalizing each one, and change events for one file within an I/O poll share one `lstat`. (by [@alexander-akait](https://github.com/alexander-akait) in [#388](https://github.com/webpack/watchpack/pull/388))

- fix: match `ignored` globs whose globstar ends a brace alternative or is followed by a brace group as before 2.6.4, match line terminators with a trailing globstar, and read nested brace groups. (by [@alexander-akait](https://github.com/alexander-akait) in [#381](https://github.com/webpack/watchpack/pull/381))

- With `ignoreInitial: false` (or `startTime: 0`), a watched directory that exists is reported itself as `add-dir` before its content, as chokidar reports it. (by [@alexander-akait](https://github.com/alexander-akait) in [#410](https://github.com/webpack/watchpack/pull/410))

- perf: use about half the memory per watched file. Watchers forward events through shared listener functions instead of closures per watcher, a closed watcher releases its DirectoryWatcher through a direct call instead of a `closed` listener, and a path with one watcher keeps it without a `Set`. On macOS and Windows, watchers started in one tick are planned together, so a scan that finds many subdirectories no longer starts direct watchers that a recursive one replaces at once. (by [@alexander-akait](https://github.com/alexander-akait) in [#389](https://github.com/webpack/watchpack/pull/389))

- Use less memory per watched file and directory: a watched file no longer has a dictionary of listeners nor an array for its single path, directory watchers allocate the maps they rarely need on first use, and scanned paths are kept as flat strings. Watching 20,800 files one by one takes 44% less heap, a watched directory tree 15% less. (by [@alexander-akait](https://github.com/alexander-akait) in [#409](https://github.com/webpack/watchpack/pull/409))

- fix: `followSymlinks` resolves `..` in a link as the OS does, stops at symlink loops, watches each link once and treats a path below a file as no link. (by [@alexander-akait](https://github.com/alexander-akait) in [#382](https://github.com/webpack/watchpack/pull/382))

- With `ignorePermissionErrors: false`, a `Watchpack` instance that starts watching an entry that cannot be read, or its directory, after a shared scan found the error now gets the `EACCES` error too, once. (by [@alexander-akait](https://github.com/alexander-akait) in [#411](https://github.com/webpack/watchpack/pull/411))

- Keep the entry link of a symlink loop as a dependency of paths below it, and do not take a directory named like `..app` for a parent directory when following symlinks. (by [@alexander-akait](https://github.com/alexander-akait) in [#387](https://github.com/webpack/watchpack/pull/387))

- `Watchpack` instances with new but equal options now share their directory watchers, as instances with the same options object already did. A tool that creates a new instance with new options on each rebuild, then closes the old one, no longer closes and reopens every watcher and rescans every directory. An `ignored` function, or a global or sticky regexp, is still shared only through the same options object. (by [@alexander-akait](https://github.com/alexander-akait) in [#412](https://github.com/webpack/watchpack/pull/412))

- Hand a symlinked directory over to another link when the watcher resolving it closes, and compare a symlink target's parent directory with the watched directory case-sensitively on Linux. (by [@alexander-akait](https://github.com/alexander-akait) in [#387](https://github.com/webpack/watchpack/pull/387))

- fix: no crash on watch events without a filename, recursive watchers match paths regardless of case and Unicode normalization, recover from root deletion on Windows and fall back to direct watchers when the merge root cannot be watched, no merging across symlinked directories, and a directory watched with a trailing slash is the same directory. (by [@alexander-akait](https://github.com/alexander-akait) in [#383](https://github.com/webpack/watchpack/pull/383))

- fix: report the content of a directory that appears in a watched directory. Files and directories created in it before watchpack could watch it, or moved in with it, now emit `change` (`add` / `add-dir`), whatever `startTime` is. (by [@alexander-akait](https://github.com/alexander-akait) in [#392](https://github.com/webpack/watchpack/pull/392))

- A path added by a later `watch()` call with `startTime: 0` is reported as added even when a directory watcher that already scanned it is reused. (by [@alexander-akait](https://github.com/alexander-akait) in [#399](https://github.com/webpack/watchpack/pull/399))

- fix: no `aggregated` event after `close()` or `pause()` in a `change` or `remove` listener, and `watch()` keeps the directory watchers the new watch still uses. (by [@alexander-akait](https://github.com/alexander-akait) in [#384](https://github.com/webpack/watchpack/pull/384))

## 2.6.4

### Patch Changes

- Keep `globToRegExp` output a valid, fast regexp for unbalanced brackets, braces and many `**/`. (by [@alexander-akait](https://github.com/alexander-akait) in [#370](https://github.com/webpack/watchpack/pull/370))

- `globToRegExp` checks that its output compiles without building a regular expression, which makes it about five times faster. (by [@alexander-akait](https://github.com/alexander-akait) in [#372](https://github.com/webpack/watchpack/pull/372))

## 2.6.3

### Patch Changes

- Report a watched missing directory that appeared while the previous watcher was paused (e.g. during a webpack build) to the watcher that replaces it, like a file; before, a `node_modules` directory created during a build could be missed until the next unrelated change, most often with polling. (by [@alexander-akait](https://github.com/alexander-akait) in [#361](https://github.com/webpack/watchpack/pull/361))

## 2.6.2

### Patch Changes

- On case-insensitive file systems, give a file watched with other casing (e.g. imported as `./B` while the file is `b.js`) the time info of the file instead of `null`, so webpack rebuilds it on every change, not only the first (fixes #228). (by [@alexander-akait](https://github.com/alexander-akait) in [#358](https://github.com/webpack/watchpack/pull/358))

- fix: do not report directories created shortly before `startTime` as changed when the initial scan sees only directories (#295). (by [@alexander-akait](https://github.com/alexander-akait) in [#350](https://github.com/webpack/watchpack/pull/350))

  Timestamp accuracy was learned only from file mtimes, so a scan that found only directories kept the 2000ms default and flagged anything created in the 2s before `startTime`. Directory mtimes now lower it the same way.

- Report changes and removals macOS loses when a directory watcher starts or stops, by rescanning the watched directories once its event stream restarts. (by [@alexander-akait](https://github.com/alexander-akait) in [#354](https://github.com/webpack/watchpack/pull/354))

- Watch a missing file whose parent path is a file (e.g. `src/foo/index.js`, tried by a resolver alias, while `src/foo` is a file) like one whose parent is missing: no more `ENOTDIR` "Watchpack Error (initial scan)" log, and the file is reported once the parent becomes a directory (fixes #226's case). (by [@alexander-akait](https://github.com/alexander-akait) in [#360](https://github.com/webpack/watchpack/pull/360))

- When the system runs out of file watchers (`ENOSPC`/`EMFILE`, e.g. `fs.inotify.max_user_watches` on Linux), poll the directories it cannot watch instead of reporting their files as removed and retrying in a loop, and log the error once with a hint (fixes #46). (by [@alexander-akait](https://github.com/alexander-akait) in [#359](https://github.com/webpack/watchpack/pull/359))

## 2.6.1

### Patch Changes

- fix: stop a tight `fs.watch` retry loop behind a dangling directory symlink, and retry once a second until its target appears. (by [@alexander-akait](https://github.com/alexander-akait) in [#346](https://github.com/webpack/watchpack/pull/346))

## 2.6.0

### Minor Changes

- feat: allow the `ignored` option to be a mixed array of glob strings and (by [@stormslowly](https://github.com/stormslowly) in [#336](https://github.com/webpack/watchpack/pull/336))
  `RegExp` instances, e.g. `ignored: ["**/.cache", /generated/]`.

  Previously an array was assumed to contain only glob strings, so passing a
  `RegExp` inside it threw `TypeError: Expected a string`. This made it
  awkward for frameworks to append their own glob ignores to a user-supplied
  `RegExp` ignore, since the two could not be combined in one value.

  Glob strings in the array are still merged into a single `RegExp`; `RegExp`
  items are tested as-is. Behaviour for string-only arrays, single strings,
  single `RegExp`s and functions is unchanged.

### Patch Changes

- fix: report a file removed after `startTime` to a watcher attached later, as a change after `startTime` already is. (by [@alexander-akait](https://github.com/alexander-akait) in [#345](https://github.com/webpack/watchpack/pull/345))

  Previously a watcher attached with a `startTime` learned of files changed since then ("outdated on attach") but not of files removed since then, so webpack missed a dependency deleted while a build ran.

- Suppress `Watchpack Error (stats)` logging for `EACCES`, `ENODEV`, and Windows `EINVAL` lstat errors in the watch-event path, matching the handling in the scan paths (e.g. `pagefile.sys` on a watched drive root with Node >= 22.17) (by [@danielroe](https://github.com/danielroe) in [#326](https://github.com/webpack/watchpack/pull/326))

## 2.5.2

### Patch Changes

- fix: retry `fs.lstat` on transient `EBUSY` errors instead of emitting a spurious `remove` event (fixes #223, #44). The retry count is controlled by the `WATCHPACK_RETRIES` environment variable (default: `3`; set to `0` or `"false"` to disable retrying). (by [@alexander-akait](https://github.com/alexander-akait) in [#293](https://github.com/webpack/watchpack/pull/293))

- Improve perfomance for ignored and improve perfomance for reduce plan. (by [@alexander-akait](https://github.com/alexander-akait) in [#289](https://github.com/webpack/watchpack/pull/289))

- perf: speed up `ignored` matchers (~35–45% faster on POSIX paths) and `reducePlan` (~20–40% faster on medium and large plans). Also adds a tinybench suite under `bench/` and a CodSpeed GitHub Actions workflow to catch future regressions. (by [@alexander-akait](https://github.com/alexander-akait) in [#287](https://github.com/webpack/watchpack/pull/287))

- fix: don't log "Watchpack Error (initial scan)" for unreadable entries inside a watched parent directory, e.g. `pagefile.sys` on WSL or `/efi` on Linux (fixes #187). `EACCES` / `ENODEV` (and `EINVAL` on Windows) errors are now handled like `EPERM` / `ENOENT` / `EBUSY`: the entry is recorded as missing and the scan continues silently. (by [@alexander-akait](https://github.com/alexander-akait) in [#298](https://github.com/webpack/watchpack/pull/298))

- fix: prevent unbounded watcher growth when a symlinked directory points back to one of its own ancestors (e.g. `a/b/loop -> ..`) with `followSymlinks: true`. Such symlinks are now recorded as plain entries instead of being descended into; symlinks pointing outside the watched tree (#231) behave as before. (by [@alexander-akait](https://github.com/alexander-akait) in [#297](https://github.com/webpack/watchpack/pull/297))
