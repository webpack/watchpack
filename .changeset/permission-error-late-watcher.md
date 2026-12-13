---
"watchpack": patch
---

With `ignorePermissionErrors: false`, a `Watchpack` instance that starts watching an entry that cannot be read, or its directory, after a shared scan found the error now gets the `EACCES` error too, once.
