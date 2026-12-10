---
"watchpack": patch
---

A path added by a later `watch()` call with `startTime: 0` is reported as added even when a directory watcher that already scanned it is reused.
