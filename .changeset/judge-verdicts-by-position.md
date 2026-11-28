---
"dsh-mnemon": patch
---

Skill backtests now ask the judge for one verdict per check in the order the checks are listed, instead of a repeated `index` number that a judge model often wrote as a string. A verdict list that still carries `index` is graded by position and no longer rejected, so a judge stops resubmitting the same payload.
