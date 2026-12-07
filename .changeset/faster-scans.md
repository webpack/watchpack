---
"watchpack": patch
---

perf: DirectoryWatcher stats scanned entries synchronously in chunks of 256 instead of one async `lstat` each (falling back to the async retry on `EBUSY`), builds entry paths without normalizing each one, and lets change events for one file within an I/O poll share one `lstat`, cutting the CPU of initial scans and of polling.
