---
"watchpack": minor
---

feat: the `change` event of `Watchpack` passes a fourth argument, `kind`: `"add"`, `"add-dir"`, `"change"`, `"unlink"` or `"unlink-dir"`. A new `ready` event fires once the initial scans of a `watch()` call are done, so `getTimeInfoEntries()` is complete when it fires.
