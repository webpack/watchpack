---
"watchpack": patch
---

fix: `followSymlinks` resolves `..` in a link as the OS does, stops at symlink loops, watches each link once and treats a path below a file as no link.
