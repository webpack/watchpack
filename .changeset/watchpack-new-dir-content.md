---
"watchpack": patch
---

fix: report the content of a directory that appears in a watched directory. Files and directories created in it before watchpack could watch it, or moved in with it, now emit `change` (`add` / `add-dir`), whatever `startTime` is.
