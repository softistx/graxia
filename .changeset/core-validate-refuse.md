---
'@softistx/graxia': minor
---

`onValidate` gains `refuse(errors)`: it answers the operation with these errors and ends the stage, so no later plugin can replace the refusal with `setResult`. A plugin that guards a document (an access rule, a signed-call check) calls `refuse`; `setResult` stays for a cache, which a later plugin may override. `refuse([])` throws a `GraxiaConfigError`.
