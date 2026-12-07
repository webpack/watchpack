---
"watchpack": patch
---

perf: DirectoryWatcher stats scanned entries synchronously instead of one async `lstat` each, cutting the CPU of initial scans and of polling. Scans yield to the event loop after 5 ms shared by all scans in a turn, and go back to async stats when a stat takes 0.5 ms or more (network mounts, cold disks), and to the async retry on `EBUSY`. Scans also build entry paths without normalizing each one, and change events for one file within an I/O poll share one `lstat`.
