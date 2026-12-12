---
"watchpack": minor
---

New `atomic` option: a file removed and written again within the delay (100 ms with `true`) is reported as one change instead of a removal and an addition, like chokidar's `atomic`.
