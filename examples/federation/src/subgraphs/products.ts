import { createGraxia } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';
import type { SigningKey } from './keys';
import { sdlOf } from './sdl';

export const PRODUCTS = [
	{ id: 'p1', name: 'Keyboard', price: 90 },
	{ id: 'p2', name: 'Monitor', price: 240 },
	{ id: 'p3', name: 'Desk lamp', price: 35 },
] as const;

type Ref = { id: string };
const byId = (id: string) => PRODUCTS.find((product) => product.id === id);

/** The products subgraph. With `key`, it refuses every call the router did not sign. */
export async function createProducts(options: { key?: SigningKey } = {}) {
	return createGraxia({
		schema: createSubgraphSchema()({
			typeDefs: await sdlOf('products'),
			resolvers: {
				Query: {
					products: () => PRODUCTS,
					product: (_root: unknown, args: { id: string }) =>
						byId(args.id) ?? null,
				},
				Product: {
					__resolveReferences: (refs: readonly Ref[]) =>
						refs.map((ref) => byId(ref.id) ?? null),
				},
			},
		}),
		plugins: options.key
			? [subgraphAuth({ name: 'products', keys: { current: options.key } })]
			: [],
	});
}
