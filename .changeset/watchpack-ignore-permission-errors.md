---
"watchpack": minor
---

New `ignorePermissionErrors` option: with `false`, an entry that cannot be read for lack of permission (`EACCES`) is reported as an `error` event, like chokidar's `ignorePermissionErrors: false`.
