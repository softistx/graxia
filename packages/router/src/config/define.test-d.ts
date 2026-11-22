import { defineRouterConfig, type RouterConfig } from '../index';

// a valid config, with the router's options, core's and `server`
const ok = defineRouterConfig({
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
	planCache: { max: 100, warmup: { top: 10 } },
	subscriptions: { sse: true },
	server: { port: 4000, hostname: '0.0.0.0' },
	health: true,
});
const typed: RouterConfig = ok;
void typed;

defineRouterConfig({
	supergraph: 'type Query { a: Int }',
	// @ts-expect-error a key the router does not know
	nope: 1,
});

defineRouterConfig({
	supergraph: 'type Query { a: Int }',
	// @ts-expect-error the port is a number
	server: { port: '4000' },
});

defineRouterConfig({
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
	// @ts-expect-error a number of milliseconds, not a string
	subgraphTimeoutMs: '1000',
});

defineRouterConfig({
	supergraph: 'type Query { a: Int }',
	// @ts-expect-error the schema comes from the supergraph
	schema: {},
});
