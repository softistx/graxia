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
  header is not sent on the upgrade. See [signed calls](./router-security.md#signed-calls-keys-and-signing). Because the token is in the `connection_init` payload, give a `ws`
  subgraph an `https:` url (the router connects to `wss:`) outside a trusted network.
- **Headers.** The headers `propagate` names and the router's `x-request-id` go on the request (`sse`)
  or on the upgrade (`ws`).
- **The phases.** `onSubgraphRequest` runs once, when the subscription opens (its payload has
  `transport: 'sse' | 'ws'`, and `'http'` for a query or mutation); `onSubgraphResponse` runs for each
  event; `onSubgraphError` runs when the subscription fails. A `retry()` from `onSubgraphError` is
  ignored: a stream that began cannot be replayed, the error stands. A result a hook sets there is the
  last one the client gets. After-hooks of `onSubgraphRequest` run once, when the subscription ends.
  See [router plugins](./router-plugins.md).

## Opening, ending and leaving

- **Opening.** The subgraph's `timeoutMs` bounds the opening: the response headers of an `sse`
  subscription, the `connection_ack` of a `ws` one. It does not limit the subscription's life. A
  subgraph that cannot be reached is `SUBGRAPH_UNAVAILABLE`, one that is too slow `SUBGRAPH_TIMEOUT`,
  as for a query, and the client gets one result with the error instead of a stream.
- **The subgraph completes.** The client's subscription completes too.
- **The subgraph ends without completing** (connection dropped, socket closed): the client gets
  `SUBGRAPH_UNAVAILABLE` and the stream ends.
- **The subgraph fails mid-stream.** The error reaches the client as the last result. In production it
  is masked as any subgraph error is (see [errors and masking](./errors.md)).
- **The client leaves, or the router is disposed.** The upstream is closed: the `sse` request is
  aborted, the `ws` subscription is completed and its socket closed (`1000`).
- **A hot reload.** A subscription stays on the supergraph it started on; at `reload.drainMs` the old
  generation closes it (with `1001` over WebSocket) and its upstream with it. See
  [hot reload](./supergraph-and-hot-reload.md).

## Defaults the router chooses

- No keep-alive pings are sent upstream; the router answers a subgraph's `ping` with `pong`.
- Events of a `ws` subgraph are buffered, up to 1000 not yet read by the client; past that the
  subscription fails with `SUBGRAPH_UNAVAILABLE` rather than growing without bound.
- No automatic reconnection: a dropped subscription ends, the client resubscribes.

## Limits

- One upstream connection per subscription. Sharing a socket across subscriptions is on the
  [roadmap](../roadmap.md).
- `@defer` and `@stream` do not apply to subscriptions.
