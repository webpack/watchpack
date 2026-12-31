---
"watchpack": patch
---

Stop reporting files and directories created shortly before `startTime` when their mtime falls on a whole second, and removals from before `startTime` when a later poll finished at it.
