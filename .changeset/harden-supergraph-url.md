---
'@softistx/graxia-router': minor
---

BREAKING (pre-1.0): `supergraph: { url }` is read over https: a plain `http:` url is refused (a `GraxiaConfigError` naming the fix) unless its host is `localhost`, `127.0.0.1` or `::1`, or `allowInsecure: true` is set, and so is a redirect hop to plain http (refused before it is requested; at most 5 redirects are followed, and `headers` are sent only to the origin given). The body is read as a stream and capped by the new `maxBytes` option (10 MiB by default): a `Content-Length` over it fails early, a longer body is cancelled, and the router keeps serving the supergraph it has. The guide documents the supergraph as a trust root.

Migration: serve the supergraph over https, or set `allowInsecure: true` for a plain-http source you trust (a `localhost` url needs nothing).
