---
"watchpack": minor
---

New `cwd` option: relative paths passed to `watch()` are resolved in it, and paths in events are reported relative to it, like chokidar's `cwd`.
