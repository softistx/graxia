import { exposedError } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ref = { id: string };

/** What a test turns on a running fixture. */
export interface Knobs {
	/** Milliseconds `Mutation.rename` waits before it writes. */
	renameDelayMs: number;
	/** Milliseconds `Query.slow` waits before it answers. */
	slowMs: number;
	/** Milliseconds a `User.name` read waits before it answers: the slow entity fetch. */
	nameDelayMs: number;
	/** Whether a `User.name` read throws, after its delay: the failing entity fetch. */
	nameFails: boolean;
}

/** The knobs at rest: no delay anywhere. */
export const defaultKnobs = (): Knobs => ({
	renameDelayMs: 0,
	slowMs: 0,
	nameDelayMs: 0,
	nameFails: false,
});

export const USERS = `${LINK}
type Query {
	me: User
	slow: String
	missing: String
	crash: String
}
type Mutation {
	rename(id: ID!, name: String!): User
}
type User @key(fields: "id") {
	id: ID!
	name: String
}`;

export const PRODUCTS = `${LINK}
type Query {
	products: [Product!]!
}
type Mutation {
	setPrice(id: ID!, price: Int!): Product
}
type Product @key(fields: "id") {
	id: ID!
	name: String
	price: Int
}`;

export const REVIEWS = `${LINK}
type Query {
	latestReview: Review
}
type Review {
	id: ID!
	body: String
	author: User
	product: Product
}
type User @key(fields: "id") {
	id: ID!
	reviews: [Review!]!
}
type Product @key(fields: "id") {
	id: ID!
	reviews: [Review!]!
}`;

export interface State {
	names: Record<string, string>;
	prices: Record<string, number>;
}

export const initialState = (): State => ({
	names: { u1: 'Ada', u2: 'Grace' },
	prices: { p1: 10, p2: 20, p3: 30 },
});

const review = (id: string, author: string, product: string) => ({
	id,
	body: `review ${id}`,
	author: { id: author },
	product: { id: product },
});

export const REVIEWS_DATA = [
	review('r1', 'u1', 'p1'),
	review('r2', 'u2', 'p1'),
	review('r3', 'u1', 'p2'),
	review('r4', 'u2', 'p3'),
];

export function usersSchema(state: State, knobs: Knobs, log: string[]) {
	return createSubgraphSchema()({
		typeDefs: USERS,
		resolvers: {
			Query: {
				me: () => ({ id: 'u1' }),
				slow: async () => {
					await sleep(knobs.slowMs);
					return 'done';
				},
				missing: () => {
					throw exposedError('NOT_FOUND', 'No such thing.', {
						fix: 'Ask for another.',
					});
				},
				crash: () => {
					throw new Error('the users database is down');
				},
			},
			Mutation: {
				rename: async (_: unknown, args: { id: string; name: string }) => {
					log.push('rename:start');
					await sleep(knobs.renameDelayMs);
					state.names[args.id] = args.name;
					log.push('rename:end');
					return { id: args.id };
				},
			},
			User: {
				__resolveReferences: (refs: readonly Ref[]) =>
					refs.map((ref) => ({ id: ref.id })),
				name: async (user: Ref) => {
					await sleep(knobs.nameDelayMs);
					if (knobs.nameFails)
						throw new Error('name store failed: db-7 refused');
					return state.names[user.id];
				},
			},
		},
	});
}

export function productsSchema(state: State, log: string[]) {
	return createSubgraphSchema()({
		typeDefs: PRODUCTS,
		resolvers: {
			Query: {
				products: () => Object.keys(state.prices).map((id) => ({ id })),
			},
			Mutation: {
				setPrice: (_: unknown, args: { id: string; price: number }) => {
					log.push('setPrice');
					state.prices[args.id] = args.price;
					return { id: args.id };
				},
			},
			Product: {
				__resolveReferences: (refs: readonly Ref[]) =>
					refs.map((ref) => ({ id: ref.id })),
				name: (product: Ref) => `product ${product.id}`,
				price: (product: Ref) => state.prices[product.id],
			},
		},
	});
}

export function reviewsSchema() {
	const of = (key: 'author' | 'product') => (parent: Ref) =>
		REVIEWS_DATA.filter((row) => row[key].id === parent.id);
	return createSubgraphSchema()({
		typeDefs: REVIEWS,
		resolvers: {
			Query: { latestReview: () => REVIEWS_DATA[0] },
			User: {
				__resolveReferences: (refs: readonly Ref[]) =>
					refs.map((ref) => ({ id: ref.id })),
				reviews: of('author'),
			},
			Product: {
				__resolveReferences: (refs: readonly Ref[]) =>
					refs.map((ref) => ({ id: ref.id })),
				reviews: of('product'),
			},
		},
	});
}
