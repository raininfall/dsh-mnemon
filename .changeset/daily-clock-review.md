---
"dsh-mnemon": minor
---

Run automatic idle review and Skills evolution review at a configurable daily local time (`idleReview.at`, default `00:00`) instead of a continuous-idle debounce. Review only runs when the daily clock fires: a session that reopens after missing an occurrence never catches it up in-process, and the daily sweep still covers sessions with no loaded Agent. `idleReviewMs` is deprecated and ignored.
