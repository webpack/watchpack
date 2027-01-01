---
"watchpack": minor
---

Add `getTimeInfoEntries({ lazy: true })`, which gives the entries of `collectTimeInfoEntries` as maps that read a file entry only when it is asked for, until a change, a directory read, `size` or iteration copies them all.
