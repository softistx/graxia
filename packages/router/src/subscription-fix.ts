/**
 * The `fix` of core's `SUBSCRIPTION_NOT_SUPPORTED` refusal, worded for the
 * router: a subscription sent as a plain JSON `POST` is refused before any
 * subgraph is asked, and the way out is the transport the client opens to the
 * router, which then reaches the subgraph over its own `subscriptions`
 * transport. It follows the transports the router has on.
 */
export function routerRefusalFix(transports: {
	readonly sse: boolean;
	readonly ws: boolean;
}): string {
	const { sse, ws } = transports;
	if (sse && ws)
		return 'The router serves subscriptions over its own transports, not over a plain POST: send the subscription to the router with "Accept: text/event-stream", or over a graphql-transport-ws WebSocket. Which transport the router uses to reach the subgraph is its subgraphs.<name>.subscriptions option.';
	if (sse)
		return 'The router serves subscriptions over server-sent events only: send the subscription to the router with "Accept: text/event-stream".';
	if (ws)
		return 'The router serves subscriptions over WebSocket only: open a graphql-transport-ws WebSocket to the router and subscribe there.';
	return 'The router serves no subscription transport (subscriptions.sse and subscriptions.ws are off): turn one on, or run the operation as a query or a mutation.';
}
