---
'@softistx/graxia': minor
---

The after-hooks of `onExecute` and `onSubscribe` compose: `result` in their payload is now read live, so an after-hook sees the result an earlier after-hook set with `setResult`. Before, every after-hook read the result as executed, and a second `setResult({ ...result, … })` threw the first one's change away. `result` is read-only; use `setResult`.

Breaking (types only): `OnExecuteDone.result`, the payload of the after-hooks of `onExecute` and `onSubscribe`, is now `readonly`, so a hook that assigns `done.result = …` no longer type-checks (no runtime change for one that only reads it). Replace the assignment with `done.setResult(…)`.
