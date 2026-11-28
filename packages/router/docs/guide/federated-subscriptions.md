# Federated subscriptions

A subscription sent to the router reaches the subgraph that owns its root field, and each event it
sends is answered as a whole: the fields that belong to other subgraphs are resolved for that event.
The client chooses its transport (server-sent events or `graphql-transport-ws`, as with any graxia
server); the router chooses how it reaches each subgraph.

```ts
import { createRouter } from '@softistx/graxia-router';

declare const supergraph: string;

const router = createRouter({
	supergraph,
	subgraphs: {
		// The default: server-sent events over HTTP.
		feed: { subscriptions: 'sse' },
		// One WebSocket per subscription.
		chat: { subscriptions: 'ws' },
	},
});
```

With `feed` owning `Subscription.userJoined: User!` and `users` owning `User.name`:

```graphql
subscription {
	userJoined {
		id
		name # fetched from users, once per event, with the router's usual entity batching
	}
}
```

## Choosing the transport to a subgraph

`subscriptions` is an option of each entry of `subgraphs` (`SubgraphOverride`):

| Value   | How the router subscribes                                                                                                                                |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'sse'` | A `POST` with `accept: text/event-stream`, the "distinct connections" mode of graphql-sse that graxia's own server speaks. This is the default.          |
| `'ws'`  | A WebSocket with the `graphql-transport-ws` subprotocol: `connection_init`, `connection_ack`, then `subscribe`. One socket per subscription, not shared. |

- A subgraph run in process (an `app`) is always reached through its `fetch`, with no socket, and
  streams its events as they are produced. `subscriptions: 'ws'` on one is a `GraxiaConfigError`.
- Any other value is a `GraxiaConfigError` at `createRouter`.
- The two transports are independent of the client's: an SSE client can be served from a `ws` subgraph
  and the other way round.

## What is forwarded

- **The token.** With `keys`, an `sse` subscription carries `x-graxia-subgraph-token` in its headers, as
  every call does. A `ws` subscription carries it in the `connection_init` payload
  (`graxiaSubgraphToken`, signed for the connection), which is where `subgraphAuth` reads it; the
  header is not sent on the upgrade. With `signing.bindSocketOperation` the token also covers the operation, and the subgraph opens that one only
  ([bound sockets](./router-security.md#rollout-of-bound-sockets)). See [signed calls](./router-security.md#signed-calls-keys-and-signing). Because the token is in the `connection_init` payload, give a `ws`
  subgraph an `https:` url (the router connects to `wss:`) outside a trusted network.
- **Headers.** The headers `propagate` names and the router's `x-request-id` go on the request (`sse`)
  or on the upgrade (`ws`).
- **The phases.** `onSubgraphRequest` runs when the subscription opens, and again when a `ws` socket or an `sse` stream is reopened at its age limit (see below); its payload has
  `transport: 'sse' | 'ws'`, and `'http'` for a query or mutation. `onSubgraphResponse` runs for each
  event; `onSubgraphError` runs when the subscription fails. A `retry()` from `onSubgraphError` is
  ignored: a stream that began cannot be replayed, the error stands. A result a hook sets there is the
  last one the client gets. The after-hooks of every `onSubgraphRequest` run once per upstream connection: when the subscription ends, or, for a `ws` socket or an `sse` stream reopened at its age limit, when that connection is replaced.
  See [router plugins](./router-plugins.md).

## Opening, ending and leaving

- **Opening.** The subgraph's `timeoutMs` bounds the opening: the response headers of an `sse`
  subscription, the `connection_ack` of a `ws` one. It does not limit the subscription's life. A
  subgraph that cannot be reached is `SUBGRAPH_UNAVAILABLE`, one that is too slow `SUBGRAPH_TIMEOUT`,
  as for a query, and the client gets one result with the error instead of a stream.
- **The subgraph completes.** The client's subscription completes too.
- **The subgraph ends without completing** (connection dropped, socket closed): the client gets
  `SUBGRAPH_UNAVAILABLE` and the stream ends. One close is not an end: see the next point.
- **The socket reaches its age limit** (a `ws` subgraph). A subgraph that bounds its sockets with
  `subgraphAuth`'s `maxConnectionAgeSeconds` closes a socket with `4403` once it is that old. The router
  reopens the upstream with a freshly signed token (the `onSubgraphRequest` hooks run again, so the router
  signs a new one), subscribes the same operation, and the client's stream goes on without a visible
  break. **Events the subgraph publishes between the close and the new acknowledgement are missed**: a
  subscription that cannot lose events resumes from its own cursor. It is bounded: a reopening refused
  before its acknowledgement (a `4401` or `4403` at the handshake, a timeout), or a reopened socket
  closed again within 500 ms of its opening, ends the stream with `SUBGRAPH_UNAVAILABLE`, so a subgraph
  that always refuses is never retried in a loop. A `4403` before the acknowledgement is a refusal, not
  an age limit.
- **An event stream reaches its age limit** (an `sse` subgraph). A subgraph that bounds its signed streams
  with `subgraphAuth`'s `maxConnectionAgeSeconds` ends one with a last `next` event whose error has the code
  `SUBGRAPH_TOKEN_EXPIRED`, then `complete`. The router reads that coded error as the age limit, keeps it
  from the client, signs a new token and reopens the subscription as it does for a socket: the client's
  stream goes on, and events published between the two are missed. The same bounds apply (a reopening that
  fails, or a reopened stream that ends within 500 ms, ends the stream with `SUBGRAPH_UNAVAILABLE`). A
  `complete` without that error is a real end and is not reopened, and a coded error followed by more events is not an age limit: the router passes it to the client and keeps reading.
- **The subgraph fails mid-stream.** The error reaches the client as the last result. In production it
  is masked as any subgraph error is (see [errors and masking](./errors.md)).
- **The client leaves, or the router is disposed.** The upstream is closed: the `sse` request is
  aborted, the `ws` subscription is completed and its socket closed (`1000`).
- **A hot reload.** A subscription stays on the supergraph it started on; at `reload.drainMs` the old
  generation closes it (with `1001` over WebSocket) and its upstream with it. See
  [hot reload](./supergraph-and-hot-reload.md).

## Defaults the router chooses

- No keep-alive pings are sent upstream; the router answers a subgraph's `ping` with `pong`.
- Events of a `ws` subgraph are buffered, up to 1000 not yet read by the client and up to 8 MiB
  (8388608 bytes, counting the messages as received); past either bound the subscription fails with
  `SUBGRAPH_UNAVAILABLE` ("more than 1000 results ahead of its client", or "more than 8388608 bytes
  ahead of its client") rather than growing without bound. A result larger than the byte bound that
  arrives when nothing is waiting is kept: only a client that is already behind is cut.
- One event (`sse`) or one message (`ws`) holds at most the subgraph's `maxResponseBytes` (10 MiB by
  default), the cap a response body over HTTP has, counted in bytes: an event without a blank line, a
  huge `data:` line or a large frame fails the subscription with `SUBGRAPH_BAD_RESPONSE` ("sent a
  subscription event over maxResponseBytes") instead of growing in memory. An event counts its lines,
  line ends not included. The cap is the one that bounds a single message; the buffer above bounds the
  messages waiting for a slow client.
- The `signal` the `onSubgraphRequest` hooks receive for a subscription is aborted when the client
  leaves, when the opening times out (`timeoutMs`), when the upstream closes, and when the socket cannot be
  created, as the signal of a call over HTTP is. A reopening (the age limit above) re-runs the hooks with a fresh signal.
- No automatic reconnection after a dropped connection: a dropped subscription ends, the client resubscribes. The one exception is a subscription that reached its subgraph's age limit (a `ws` socket closed with `4403`, an event stream ended with the `SUBGRAPH_TOKEN_EXPIRED` error), which is reopened (see above).

## Limits

- One upstream connection per subscription. Sharing a socket across subscriptions is on the
  [roadmap](../roadmap.md).
- `@defer` and `@stream` do not apply to subscriptions.
