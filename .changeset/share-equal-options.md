---
"watchpack": patch
---

`Watchpack` instances with new but equal options now share their directory watchers, as instances with the same options object already did. A tool that creates a new instance with new options on each rebuild, then closes the old one, no longer closes and reopens every watcher and rescans every directory. An `ignored` function, or a global or sticky regexp, is still shared only through the same options object.
