---
"watchpack": patch
---

fix: DirectoryWatcher runs rescans requested mid-scan, keeps watching a replaced directory, reports the removal of a watched directory, keeps NFD names on Linux, tracks entries that change between file and directory, routes removals by exact name when names differ only in case, bounds the removals it remembers, reports a missing directory as missing in time info, counts subdirectories for outdated-on-attach, and with `followSymlinks` follows links created while watching, stops at symlink cycles, and stops watching the targets of removed links.
