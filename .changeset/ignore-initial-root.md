---
"watchpack": patch
---

With `ignoreInitial: false` (or `startTime: 0`), a watched directory that exists is reported itself as `add-dir` before its content, as chokidar reports it.
