import { createGraxia } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';
import type { SigningKey } from './keys';
import { sdlOf } from './sdl';

export const USERS = [
	{ id: 'u1', name: 'Ada' },
	{ id: 'u2', name: 'Grace' },
] as const;

type Ref = { id: string };
const byId = (id: string) => USERS.find((user) => user.id === id);

/** The users subgraph. With `key`, it refuses every call the router did not sign. */
export async function createUsers(options: { key?: SigningKey } = {}) {
	return createGraxia({
		schema: createSubgraphSchema()({
			typeDefs: await sdlOf('users'),
			resolvers: {
				Query: {
					me: () => byId('u1') ?? null,
					user: (_root: unknown, args: { id: string }) => byId(args.id) ?? null,
				},
				User: {
					// One call for all the users of a query: the router batches them.
					__resolveReferences: (refs: readonly Ref[]) =>
						refs.map((ref) => byId(ref.id) ?? null),
				},
			},
		}),
		plugins: options.key
			? [subgraphAuth({ name: 'users', keys: { current: options.key } })]
			: [],
	});
}
