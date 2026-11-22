import type { z } from 'zod';
import { defineRouterConfig, type RouterConfig } from '../index';
import type { CONFIG_SCHEMA } from './schema';

// drift guard: the schema and `RouterConfig` name the same options
type SchemaOptions = keyof z.input<typeof CONFIG_SCHEMA>;
type OnlyInTypes = Exclude<keyof RouterConfig, SchemaOptions>;
type OnlyInSchema = Exclude<SchemaOptions, keyof RouterConfig>;
const noOptionOnlyInTypes: [OnlyInTypes] extends [never] ? true : OnlyInTypes =
	true;
const noOptionOnlyInSchema: [OnlyInSchema] extends [never]
	? true
	: OnlyInSchema = true;
void noOptionOnlyInTypes;
void noOptionOnlyInSchema;

// a valid config, with the router's options, core's and `server`
const ok = defineRouterConfig({
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
	planCache: { max: 100, warmup: { top: 10 } },
	subscriptions: { sse: true },
	server: { port: 4000, hostname: '0.0.0.0' },
	dev: {
		sdl: { products: './products.graphql' },
		commands: {
			products: { cmd: ['bun', 'run', 'products'], readyTimeoutMs: 5000 },
		},
		watch: ['./sdl'],
		debounceMs: 100,
		events: '/__graxia/dev/events',
	},
	health: true,
});
const typed: RouterConfig = ok;
void typed;

defineRouterConfig({
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
	// @ts-expect-error a key the dev block does not know
	dev: { debounce: 100 },
});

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
