---
"watchpack": patch
---

Use less memory per watched file and directory: a watched file no longer has a dictionary of listeners nor an array for its single path, directory watchers allocate the maps they rarely need on first use, and scanned paths are kept as flat strings. Watching 20,800 files one by one takes 44% less heap, a watched directory tree 15% less.
