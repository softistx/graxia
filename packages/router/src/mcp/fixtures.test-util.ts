import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { composeSupergraph } from '@softistx/graxia-federation/compose';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@tag", "@inaccessible"])';

/** The catalogue subgraph. `internalCost` is `@inaccessible`; `secret` and `Product.note` carry `@tag(name: "staff")`. */
export const catalogue = (extra = '') => `${LINK}
type Query {
	product(id: ID!): Product
	products: [Product!]!
	internalCost: Int @inaccessible
	secret: String @tag(name: "staff")
	${extra}
}
type Product @key(fields: "id") {
	id: ID!
	name: String
	note: String @tag(name: "staff")
}`;

/** The reviews subgraph: `Product.reviews` lives here, so `product { reviews }` crosses two subgraphs. */
export const REVIEWS = `${LINK}
type Query {
	latestReview: Review
}
type Review {
	id: ID!
	body: String
}
type Product @key(fields: "id") {
	id: ID!
	reviews: [Review!]!
}`;

const ref = (parent: { id: string }) => ({ id: parent.id });
const refs = (list: readonly { id: string }[]) => list.map(ref);

/** The documents of the two subgraphs, as persisted operations. */
export const PRODUCT_REVIEWS =
	'"""A product and what people wrote about it.""" query ProductReviews($id: ID!) { product(id: $id) { id name reviews { body } } }';
export const PRODUCT_NAMES =
	'"""The names of all products.""" query ProductNames { products { name } }';

/** A running subgraph: its url, and what it was asked. */
export interface Served {
	readonly url: string;
	readonly queries: string[];
	stop(): Promise<void>;
}

function serve(handle: (request: Request) => Promise<Response>): Served {
	const queries: string[] = [];
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			queries.push(((await request.clone().json()) as { query: string }).query);
			return handle(request);
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}/graphql`,
		queries,
		stop: () => server.stop(true),
	};
}

/** The catalogue and the reviews subgraphs on local ports. */
export interface Subgraphs {
	readonly catalogue: Served;
	readonly reviews: Served;
	/** The supergraph of the two, with `extra` added to the catalogue's `Query`. */
	compose(extra?: string): Promise<string>;
	stop(): Promise<void>;
}

/** Starts both subgraphs; the catalogue answers three products named after their ids. */
export function startSubgraphs(): Subgraphs {
	const catalogueApp = createGraxia({
		schema: createSubgraphSchema()({
			typeDefs: catalogue(),
			resolvers: {
				Query: {
					product: (_: unknown, args: { id: string }) => ({ id: args.id }),
					products: () => refs([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]),
					internalCost: () => 7,
					secret: () => 'staff only',
				},
				Product: {
					__resolveReferences: refs,
					name: (p: { id: string }) => `product ${p.id}`,
					note: () => 'a note',
				},
			},
		}),
		onUnexpected: false,
	});
	const reviewsApp = createGraxia({
		schema: createSubgraphSchema()({
			typeDefs: REVIEWS,
			resolvers: {
				Query: { latestReview: () => ({ id: 'r1', body: 'great' }) },
				Product: {
					__resolveReferences: refs,
					reviews: (p: { id: string }) => [
						{ id: 'r1', body: `great ${p.id}` },
						{ id: 'r2', body: `fine ${p.id}` },
					],
				},
			},
		}),
		onUnexpected: false,
	});
	const catalogueServed = serve((request) => catalogueApp.fetch(request));
	const reviewsServed = serve((request) => reviewsApp.fetch(request));
	return {
		catalogue: catalogueServed,
		reviews: reviewsServed,
		async compose(extra = '') {
			const composed = await composeSupergraph([
				{
					name: 'catalogue',
					url: catalogueServed.url,
					typeDefs: catalogue(extra),
				},
				{ name: 'reviews', url: reviewsServed.url, typeDefs: REVIEWS },
			]);
			if (!composed.ok) throw new Error('The fixture does not compose.');
			return composed.supergraphSdl;
		},
		async stop() {
			await Promise.all([
				catalogueServed.stop(),
				reviewsServed.stop(),
				catalogueApp.dispose({ timeout: 100 }),
				reviewsApp.dispose({ timeout: 100 }),
			]);
		},
	};
}

const HEADERS = {
	'content-type': 'application/json',
	accept: 'application/json, text/event-stream',
};

/** One MCP request over the stateless Streamable HTTP leg. */
export const rpc = (
	method: string,
	params: unknown = {},
	extra: HeadersInit = {},
) =>
	new Request('http://localhost/mcp', {
		method: 'POST',
		headers: { ...HEADERS, ...extra },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
	});

/** The JSON-RPC body of an MCP answer, whether it came as JSON or as one event. */
export async function bodyOf(response: Response) {
	const text = await response.text();
	return JSON.parse(
		text.startsWith('event:') || text.startsWith('data:')
			? (text.split('\n').find((l) => l.startsWith('data:')) ?? '').slice(5)
			: text,
	);
}

interface Endpoint {
	fetch(request: Request): Promise<Response>;
}

/** The names of the tools an endpoint lists. */
export async function toolNames(
	mcp: Endpoint,
	extra: HeadersInit = {},
): Promise<string[]> {
	const body = await bodyOf(await mcp.fetch(rpc('tools/list', {}, extra)));
	return body.result.tools.map((tool: { name: string }) => tool.name);
}

/** `tools/call`: the answer's `result`, and its HTTP response. */
export async function callTool(
	mcp: Endpoint,
	name: string,
	args: unknown,
	extra: HeadersInit = {},
) {
	const response = await mcp.fetch(
		rpc('tools/call', { name, arguments: args }, extra),
	);
	return { response, result: (await bodyOf(response)).result };
}

/** The two persisted operations the tests serve as typed tools. */
export const DOCUMENTS = { a: PRODUCT_REVIEWS, b: PRODUCT_NAMES };

/** A persisted operation that the supergraph with `extra: Int` accepts, and one no supergraph accepts. */
export const EXTRA = '"""The extra field.""" query Extra { extra }';
export const BAD =
	'"""Asks for a field nobody has.""" query Bad { nothingHere }';
