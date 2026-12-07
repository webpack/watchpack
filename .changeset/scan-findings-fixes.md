---
"watchpack": patch
---

fix: a set of watching bugs: `ignored` globs whose globstar ends a brace alternative or matches line terminators, rescans requested mid-scan, directories that are replaced, removed or watched with a trailing slash or a relative path, NFD file names on Linux, symlink loops, `..` and paths below files in `followSymlinks`, symlink cycles and retargeted links in nested watching, case-only name differences, unwatchable recursive merge roots, and `aggregated` after `close()` in a listener.
