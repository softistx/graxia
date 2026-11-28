---
'@softistx/graxia-router': patch
---

The plan cache's review follow-ups: the hot list written to the shared store skips documents longer than the length cap, as the one read from it does, and a plan the store answers after execution has started no longer changes the plan record or the `graxia.plan.cache` span attribute.
