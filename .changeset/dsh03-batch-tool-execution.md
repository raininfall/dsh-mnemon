---
"dsh-mnemon": patch
---

Execute host tools through the DSH 0.3 batch API. DSH 0.3 replaced `tools.setExecutor` with `setRoot` and changed `tools.execute` to take one batch of call blocks and return one settled outcome per call, so the old capability probe reported no batch support and every host-side tool call (idle-review admission, subagent results, durable completion) failed with `execution-error`. The probe now also accepts `setRoot`, a batch call wraps the single call in a `calls` array and matches the returned outcome by call id, rejecting malformed batches that omit or duplicate it. The `@deepseek-ai/dsh-app-boot` and `@deepseek-ai/dsh-typert-protocol` peer ranges now carry the 0.3 window the `engines.dsh` field already allowed.
