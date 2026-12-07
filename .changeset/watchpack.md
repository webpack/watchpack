---
"watchpack": patch
---

fix: no `aggregated` event after `close()` or `pause()` in a `change` or `remove` listener, and `watch()` keeps the directory watchers the new watch still uses.
