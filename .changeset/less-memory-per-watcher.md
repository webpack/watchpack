---
"watchpack": patch
---

perf: use about half the memory per watched file. Watchers forward events through shared listener functions instead of closures per watcher, a closed watcher releases its DirectoryWatcher through a direct call instead of a `closed` listener, and a path with one watcher keeps it without a `Set`. On macOS and Windows, watchers started in one tick are planned together, so a scan that finds many subdirectories no longer starts direct watchers that a recursive one replaces at once.
