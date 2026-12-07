---
"watchpack": patch
---

fix: no crash on watch events without a filename, recursive watchers match paths regardless of case and Unicode normalization, recover from root deletion on Windows and fall back to direct watchers when the merge root cannot be watched, no merging across symlinked directories, and a directory watched with a trailing slash is the same directory.
