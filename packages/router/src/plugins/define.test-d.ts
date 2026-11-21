import {
	type ContextInit,
	definePlugin,
	type Empty,
	type GraxiaPlugin,
	type RequestState,
} from '@softistx/graxia';
import type { DocumentNode, FieldNode, OperationTypeNode } from 'graphql';
import {
	createRouter,
	defineRouterPlugin,
	type OnSubgraphErrorPayload,
	type OnSubgraphRequestDone,
	type OnSupergraphPayload,
	type RouterPlugin,
	type SubgraphError,
	type SubgraphFetch,
	type SubgraphResult,
	type SupergraphInfo,
} from '../index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

declare const supergraph: string;

// the direct form: nothing required, the name and the added context inferred
const tenant = defineRouterPlugin({
	name: 'tenant',
	onContext: () => ({ tenant: 'acme' }),
	onSupergraph: (payload) => {
		assertType<Equal<typeof payload, OnSupergraphPayload>>();
		assertType<Equal<typeof payload.previous, SupergraphInfo | undefined>>();
	},
	onPlan: (step) => {
		assertType<Equal<typeof step.kind, 'root' | 'entity'>>();
		assertType<Equal<typeof step.fieldNodes, readonly FieldNode[]>>();
		assertType<Equal<typeof step.state, RequestState>>();
		// what the plugin adds is in the context its own phases read
		assertType<Equal<typeof step.context.tenant, string>>();
		return (done) => {
			assertType<Equal<typeof done.subgraphs, readonly string[]>>();
		};
	},
	onSubgraphRequest: (call) => {
		assertType<Equal<typeof call.subgraph, string>>();
		assertType<Equal<typeof call.document, DocumentNode>>();
		assertType<Equal<typeof call.operationType, OperationTypeNode>>();
		assertType<Equal<typeof call.headers, Headers>>();
		assertType<Equal<typeof call.fetch, SubgraphFetch>>();
		call.setFetch((url, init) => fetch(url, init));
		call.respond({ data: null });
		// @ts-expect-error a result has `data`
		call.respond({});
		return (done) => {
			assertType<Equal<typeof done, OnSubgraphRequestDone>>();
			assertType<Equal<typeof done.result, SubgraphResult | undefined>>();
		};
	},
	onSubgraphResponse: (response) => {
		assertType<Equal<typeof response.status, number>>();
		assertType<Equal<typeof response.result, SubgraphResult>>();
		response.setResult({ data: {}, errors: [{ message: 'no' }] });
	},
	onSubgraphError: (failure) => {
		assertType<Equal<typeof failure, OnSubgraphErrorPayload>>();
		assertType<Equal<typeof failure.error, SubgraphError>>();
		failure.retry();
	},
});
assertType<
	Equal<typeof tenant, RouterPlugin<Empty, { tenant: string }, 'tenant'>>
>();

// a router plugin is a graxia plugin
const asGraxia: GraxiaPlugin<Empty, { tenant: string }, 'tenant'> = tenant;
void asGraxia;

// the hooks may be asynchronous, onPlan aside
defineRouterPlugin({
	name: 'async',
	onSupergraph: async () => {},
	onSubgraphRequest: async () => async () => {},
	onSubgraphResponse: async () => {},
	onSubgraphError: async () => {},
});
defineRouterPlugin({
	name: 'async-plan',
	// @ts-expect-error planning does not wait: onPlan is synchronous
	onPlan: async () => {},
});

// the curried form names what the plugin requires from the context
const needsUser = defineRouterPlugin<{ user: string }>()({
	name: 'needs-user',
	onPlan: ({ context }) => {
		assertType<Equal<typeof context.user, string>>();
	},
});
const auth = definePlugin<{ request: Request }>()({
	name: 'auth',
	onContext: ({ context }) => ({ user: context.request.url }),
});
const withRequest = (_init: ContextInit<{ request: Request }>) => ({});

// createRouter checks a router plugin's requirement like any plugin's
createRouter({ supergraph, plugins: [tenant] });
createRouter({ supergraph, context: withRequest, plugins: [auth, needsUser] });
createRouter({
	supergraph,
	context: () => ({ user: 'ada' }),
	plugins: [needsUser],
});
// @ts-expect-error `user` is provided by nothing
createRouter({ supergraph, plugins: [needsUser] });
// @ts-expect-error `user` is added by `auth`, which comes after
createRouter({ supergraph, context: withRequest, plugins: [needsUser, auth] });

// @ts-expect-error the direct form takes no type argument
defineRouterPlugin<{ user: string }>({ name: 'typed' });
// @ts-expect-error a plugin has a name
defineRouterPlugin({ onPlan: () => {} });
