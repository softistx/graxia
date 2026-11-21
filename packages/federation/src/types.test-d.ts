import type { SchemaWithContext } from '@softistx/graxia';
import { Source } from 'graphql';
import {
	createSubgraphSchema,
	type FederationVersion,
	federationDirectives,
	type SubgraphSchemaOptions,
} from './index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

type Ctx = { user: { id: string } };
const typeDefs =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9") type Query { me: String }';

// the resolver context is Ctx, and the schema carries it
const schema = createSubgraphSchema<Ctx>()({
	typeDefs: new Source(typeDefs, 'users.graphql'),
	resolvers: {
		Query: {
			me: (_parent, _args, ctx) => {
				assertType<Equal<typeof ctx, Ctx>>();
				return ctx.user.id;
			},
		},
	},
});
assertType<Equal<typeof schema, SchemaWithContext<Ctx>>>();

// an array of sources, an array of maps and `incremental: false` are accepted
createSubgraphSchema<Ctx>()({
	typeDefs: [typeDefs, new Source('type A { id: ID }', 'a.graphql')],
	resolvers: [{ Query: { me: () => 'x' } }, {}],
	incremental: false,
});

// a typed map built for another context is refused, as with createSchema
type Typed = {
	Query: { me: (p: unknown, a: unknown, ctx: { db: 1 }) => string };
};
createSubgraphSchema<Ctx, Typed>()({
	typeDefs,
	// @ts-expect-error these resolvers expect { db: 1 }, not Ctx
	resolvers: { Query: { me: (_p, _a, ctx) => String(ctx.db) } },
});

const options: SubgraphSchemaOptions<Typed> = { typeDefs };
void options;

// only the versions the package defines
federationDirectives('v2.3');
// @ts-expect-error not a federation version of this package
federationDirectives('v3.0');
assertType<Equal<'v2.0' extends FederationVersion ? true : false, true>>();
