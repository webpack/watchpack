---
"watchpack": minor
---

Watchpack emits an `error` event for the watcher and scan errors it used to only log. Without an `error` listener, they are still logged.
