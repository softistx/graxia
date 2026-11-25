---
'@softistx/graxia': patch
---

Fix a memory leak in long-lived SSE and multipart streams: every event added a reaction to a promise that lived as long as the stream (about 95 bytes per event), so a busy subscription grew without bound. A stream also no longer waits for its source's `return()` to finish: a source suspended in an await made the end of the stream wait for its next event.
