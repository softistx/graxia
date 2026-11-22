import { type ContextInit, definePlugin } from '@softistx/graxia';
import { createRouter, type Router } from './index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

declare const supergraph: string;

type Host = { request: Request; db: string };

const auth = definePlugin<{ request: Request }>()({
	name: 'auth',
	onContext: ({ context }) => ({ user: context.request.url }),
});
const needsUser = definePlugin<{ user: string }>()({
	name: 'needs-user',
	onContext: () => ({}),
});
const needsDb = definePlugin<{ db: string }>()({
	name: 'needs-db',
	onContext: () => ({}),
});
const bare = definePlugin({ name: 'bare', onContext: () => ({ a: 1 }) });

const withRequest = (_init: ContextInit<{ request: Request }>) => ({});

// no plugin, and plugins that need nothing
createRouter({ supergraph });
createRouter({ supergraph, plugins: [bare] });
// provided by the host context type, read from the factory's `init`
createRouter({ supergraph, context: withRequest, plugins: [auth] });
// provided by the context factory
createRouter({ supergraph, context: () => ({ db: 'x' }), plugins: [needsDb] });
// added by an earlier plugin and consumed by a later one
createRouter({ supergraph, context: withRequest, plugins: [auth, needsUser] });

// @ts-expect-error `user` is provided by nothing
createRouter({ supergraph, plugins: [needsUser] });
// @ts-expect-error `request` is not in the host context
createRouter({ supergraph, plugins: [auth] });
// @ts-expect-error `user` is added by `auth`, which comes after
createRouter({ supergraph, context: withRequest, plugins: [needsUser, auth] });
// @ts-expect-error wrong type for `db`
createRouter({ supergraph, context: () => ({ db: 1 }), plugins: [needsDb] });

// the curried form: the host is explicit, the plugins are still checked
createRouter<Host>()({ supergraph, plugins: [auth, needsUser, needsDb] });
createRouter<{ request: Request }>()({
	supergraph,
	context: () => ({ db: 'x' }),
	plugins: [auth, needsDb],
});
createRouter()({ supergraph });
// @ts-expect-error `user` is provided by nothing
createRouter<Host>()({ supergraph, plugins: [needsUser] });
createRouter<{ request: Request }>()({
	supergraph,
	// @ts-expect-error `db` is missing from the host
	plugins: [auth, needsDb],
});
// @ts-expect-error `request` is not in the default host
createRouter()({ supergraph, plugins: [auth] });

// the router's own options are typed
createRouter({ supergraph, forwardSubgraphErrors: 'verbatim' });
// @ts-expect-error not a way to forward subgraph errors
createRouter({ supergraph, forwardSubgraphErrors: 'all' });
// @ts-expect-error the schema is the supergraph's
createRouter({ supergraph, schema: undefined });
// @ts-expect-error a router needs its supergraph
createRouter({});

// what comes back is typed by its host
assertType<Equal<ReturnType<typeof direct>, Router<Host>>>();
const direct = () => createRouter<Host>()({ supergraph });
const inferred = createRouter({ supergraph, context: withRequest });
assertType<Equal<typeof inferred, Router<{ request: Request }>>>();
assertType<Equal<ReturnType<typeof plain>, Router>>();
const plain = () => createRouter({ supergraph });

// The url source: `allowInsecure` is a boolean and `maxBytes` a number.
void createRouter({
	supergraph: {
		url: 'https://registry.example.com/s',
		allowInsecure: false,
		maxBytes: 1024,
	},
});
void createRouter({
	supergraph: {
		url: 'https://registry.example.com/s',
		// @ts-expect-error allowInsecure is a boolean
		allowInsecure: 'yes',
	},
});
void createRouter({
	supergraph: {
		url: 'https://registry.example.com/s',
		// @ts-expect-error maxBytes is a number of bytes
		maxBytes: '10mb',
	},
});
