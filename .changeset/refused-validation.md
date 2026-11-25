---
'@softistx/graxia': patch
'@softistx/graxia-envelop': patch
---

Mark a refused validation outcome for the after-hooks of earlier plugins: the `OnValidateDone` payload carries `refused: true` when a plugin ended `onValidate` with `refuse(errors)`, so a validation cache listed before the refusing plugin no longer stores a caller-specific refusal and refuses later allowed callers for the same document. `errors` stays in the payload for loggers. The Envelop adapter no longer hands a refusal to Envelop after-hooks.
