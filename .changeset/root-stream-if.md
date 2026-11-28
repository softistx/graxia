---
'@softistx/graxia-router': patch
---

`@stream` on a root field is refused with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED` only when it is active in the selected operation. `@stream(if: false)`, an `if: $s` whose variable is false (given or by default), a field behind `@skip(if: true)` or `@include(if: false)`, and a stream in an operation that `operationName` does not select now answer normally. A root `@stream` inside an inline fragment or a named fragment on the root is refused too.
