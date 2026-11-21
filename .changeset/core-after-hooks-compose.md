---
'@softistx/graxia': patch
---

The after-hooks of `onExecute` and `onSubscribe` compose: `result` in their payload is now read live, so an after-hook sees the result an earlier after-hook set with `setResult`. Before, every after-hook read the result as executed, and a second `setResult({ ...result, … })` threw the first one's change away. `result` is read-only; use `setResult`.
