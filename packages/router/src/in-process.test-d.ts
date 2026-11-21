import { createGraxia } from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import {
	createRouter,
	type InProcessSubgraph,
	type Router,
	type SubgraphApp,
} from './index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

declare const schema: GraphQLSchema;
declare const supergraph: string;

const open = createGraxia({ schema });
const tenanted = createGraxia<{ tenant: string }>()({ schema });
const optional = createGraxia<{ tenant?: string }>()({ schema });
const handler = { fetch: (_request: Request) => new Response() };

// an app that needs no host context: bare, or with its settings
createRouter({ subgraphs: { users: open } });
createRouter({ subgraphs: { users: { app: open } } });
createRouter({
	subgraphs: { users: { app: open, path: '/api', timeoutMs: 50 } },
});
createRouter({ subgraphs: { users: handler, products: { app: handler } } });
// a host context with no required key may be left out, or given
createRouter({ subgraphs: { users: optional } });
createRouter({ subgraphs: { users: { app: optional } } });
createRouter({
	subgraphs: { users: { app: optional, serverContext: { tenant: 'a' } } },
});

// an app whose host context has required keys comes with its serverContext
createRouter({
	subgraphs: { users: { app: tenanted, serverContext: { tenant: 'acme' } } },
});
// @ts-expect-error a bare app cannot be handed its host context
createRouter({ subgraphs: { users: tenanted } });
// @ts-expect-error serverContext is required
createRouter({ subgraphs: { users: { app: tenanted } } });
createRouter({
	// @ts-expect-error wrong type for `tenant`
	subgraphs: { users: { app: tenanted, serverContext: { tenant: 1 } } },
});
createRouter({
	// @ts-expect-error `tenant` is missing
	subgraphs: { users: { app: tenanted, serverContext: {} } },
});
// each entry is checked against its own app
createRouter({
	subgraphs: {
		users: { app: tenanted, serverContext: { tenant: 'acme' } },
		// @ts-expect-error this one needs its host context too
		products: tenanted,
		reviews: open,
	},
});

// urls, alone or mixed with apps
createRouter({ subgraphs: { users: { url: 'http://users.local/graphql' } } });
createRouter({
	subgraphs: {
		users: open,
		products: { url: 'http://p.local', sdl: 'type A' },
	},
});
// @ts-expect-error not an entry
createRouter({ subgraphs: { users: 'http://users.local/graphql' } });

// over a supergraph, an entry changes a subgraph or serves it in process
createRouter({ supergraph, subgraphs: { users: { timeoutMs: 10 } } });
createRouter({ supergraph, subgraphs: { users: open } });
// @ts-expect-error still checked over a supergraph
createRouter({ supergraph, subgraphs: { users: tenanted } });

// the curried form checks the subgraphs too
createRouter<{ request: Request }>()({ subgraphs: { users: open } });
// @ts-expect-error a bare app cannot be handed its host context
createRouter<{ request: Request }>()({ subgraphs: { users: tenanted } });

// the keys are a key or a key set
createRouter({ subgraphs: { users: open }, keys: { kid: 'k', secret: 's' } });
createRouter({
	subgraphs: { users: open },
	keys: { current: { kid: 'k', secret: 's' } },
});
// @ts-expect-error not a key
createRouter({ subgraphs: { users: open }, keys: 'secret' });

// the host of the router is its own, not its subgraphs'
const composed = createRouter({
	subgraphs: { users: { app: tenanted, serverContext: { tenant: 'acme' } } },
});
assertType<Equal<typeof composed, Router>>();

// the public types
const app: SubgraphApp<{ tenant: string }> = tenanted;
const entry: InProcessSubgraph<{ tenant: string }> = {
	app,
	serverContext: { tenant: 'acme' },
};
// @ts-expect-error serverContext is required by the type alone
const bare: InProcessSubgraph<{ tenant: string }> = { app };
createRouter({ subgraphs: { users: entry, products: bare } });
