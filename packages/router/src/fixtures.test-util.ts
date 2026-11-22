import { createGraxia } from '@softistx/graxia';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import type { GraphQLSchema } from 'graphql';
import {
	initialState,
	type Knobs,
	PRODUCTS,
	productsSchema,
	REVIEWS,
	reviewsSchema,
	USERS,
	usersSchema,
} from './subgraphs.test-util';

/** One request a fixture subgraph received. */
export interface SubgraphCall {
	readonly subgraph: string;
	readonly query: string;
	readonly variables: Record<string, unknown> | undefined;
	readonly headers: Headers;
}

/** Three subgraphs on `Bun.serve`, and the supergraph composed from them. */
export interface Fixture {
	readonly supergraphSdl: string;
	/** The url of each subgraph, as written in the supergraph. */
	readonly urls: Readonly<Record<'users' | 'products' | 'reviews', string>>;
	/** Every request received, in arrival order. */
	readonly calls: SubgraphCall[];
	/** What the resolvers did, in order: `rename:start`, `rename:end`, `setPrice`. */
	readonly log: string[];
	readonly knobs: Knobs;
	/** Empties `calls` and `log`, and resets the knobs and the data. */
	reset(): void;
	stop(): Promise<void>;
}

/** Serves a schema on a free local port, recording each request before graxia answers it. */
function serveSubgraph(
	name: string,
	schema: GraphQLSchema,
	calls: SubgraphCall[],
) {
	const graxia = createGraxia({ schema, onUnexpected: false });
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			const body = (await request.clone().json()) as {
				query: string;
				variables?: Record<string, unknown>;
			};
			calls.push({
				subgraph: name,
				query: body.query,
				variables: body.variables,
				headers: request.headers,
			});
			return graxia.fetch(request);
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}/graphql`,
		async stop() {
			await server.stop(true);
			await graxia.dispose({ timeout: 100 });
		},
	};
}

/** Starts the three subgraphs and composes their supergraph. Call `stop()` when done. */
export async function startFixture(): Promise<Fixture> {
	const calls: SubgraphCall[] = [];
	const log: string[] = [];
	const knobs: Knobs = { renameDelayMs: 0, slowMs: 0, nameDelayMs: 0 };
	const state = initialState();
	const users = serveSubgraph('users', usersSchema(state, knobs, log), calls);
	const products = serveSubgraph('products', productsSchema(state, log), calls);
	const reviews = serveSubgraph('reviews', reviewsSchema(), calls);
	const stop = async () => {
		await Promise.all([users.stop(), products.stop(), reviews.stop()]);
	};
	const composed = await composeSupergraph([
		{ name: 'users', url: users.url, typeDefs: USERS },
		{ name: 'products', url: products.url, typeDefs: PRODUCTS },
		{ name: 'reviews', url: reviews.url, typeDefs: REVIEWS },
	]);
	if (!composed.ok) {
		await stop();
		throw new Error(
			`The fixture subgraphs do not compose: ${composed.errors[0]?.message}`,
		);
	}
	return {
		supergraphSdl: composed.supergraphSdl,
		urls: { users: users.url, products: products.url, reviews: reviews.url },
		calls,
		log,
		knobs,
		reset() {
			calls.length = 0;
			log.length = 0;
			Object.assign(knobs, { renameDelayMs: 0, slowMs: 0, nameDelayMs: 0 });
			Object.assign(state, initialState());
		},
		stop,
	};
}

/** A server that answers every request with `respond`: a subgraph that misbehaves. */
export function serveRaw(
	respond: (request: Request) => Response | Promise<Response>,
) {
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: respond,
	});
	return {
		url: `http://127.0.0.1:${server.port}/graphql`,
		stop: () => server.stop(true),
	};
}

/** The url of a local port nothing listens on. */
export async function closedUrl(): Promise<string> {
	const probe = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response(),
	});
	const { port } = probe;
	await probe.stop(true);
	return `http://127.0.0.1:${port}/graphql`;
}
