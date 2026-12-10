---
"watchpack": minor
---

New `awaitWriteFinish` option: an added or changed file is reported once its size and mtime stop changing for `stabilityThreshold` ms, like chokidar's `awaitWriteFinish`.
