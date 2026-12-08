---
"watchpack": minor
---

feat: the `change` event of `Watchpack` passes a fourth argument, `kind`: `"add"`, `"addDir"`, `"change"`, `"unlink"` or `"unlinkDir"`. A new `ready` event fires once the initial scans of a `watch()` call are done, so `getTimeInfoEntries()` is complete when it fires.
