import type { Graxia } from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import { createGeneration } from './generation';
import type { RouterOptions } from './options';

/**
 * A federation router: what `createGraxia` returns, over a supergraph. Mount
 * it, serve it, test it and dispose of it like any graxia instance.
 */
export interface Router<HostCtx extends object = Record<never, never>>
	extends Graxia<HostCtx> {
	/** The public API schema of the supergraph: what clients query, without the federation machinery. */
	readonly schema: GraphQLSchema;
}

/** Copies what core hangs on its instance under a symbol (the CSRF header the test client reads), so the router answers for it. */
function mirrorSymbols(router: object, graxia: object): void {
	for (const key of Object.getOwnPropertySymbols(graxia)) {
		if (key === Symbol.asyncDispose) continue;
		const descriptor = Object.getOwnPropertyDescriptor(graxia, key);
		if (descriptor) Object.defineProperty(router, key, descriptor);
	}
}

/**
 * Creates a federation router over a supergraph: a graxia instance whose
 * schema is the supergraph's public API and whose fields resolve by calling
 * the subgraphs over HTTP. Every other option is `createGraxia`'s and applies
 * at the router: limits, cost, CSRF, trusted documents, introspection,
 * masking, plugins, telemetry.
 *
 * Throws a `GraxiaConfigError` when the supergraph or a subgraph option
 * cannot be used.
 *
 * @example
 * const router = createRouter({ supergraph: supergraphSdl });
 * router.serve({ port: 4000 });
 *
 * @example The host typed explicitly
 * const router = createRouter<{ db: Db }>({ supergraph, context: ({ serverContext }) => ({ db: serverContext.db }) });
 */
export function createRouter<HostCtx extends object = Record<never, never>>(
	options: RouterOptions<HostCtx>,
): Router<HostCtx> {
	// Read once, as core reads it for introspection and trusted documents.
	const exposeErrors = process.env['NODE_ENV'] !== 'production';
	const { graxia } = createGeneration(options, exposeErrors);
	const router: Router<HostCtx> = {
		get schema() {
			return graxia.schema;
		},
		get limits() {
			return graxia.limits;
		},
		get trustedDocuments() {
			return graxia.trustedDocuments;
		},
		get ready() {
			return graxia.ready;
		},
		get websocket() {
			return graxia.websocket;
		},
		fetch: (...args) => graxia.fetch(...args),
		execute: (args) => graxia.execute(args),
		serve: (...args) => graxia.serve(...args),
		upgrade: (...args) => graxia.upgrade(...args),
		isUpgrade: (request) => graxia.isUpgrade(request),
		dispose: (disposeOptions) => graxia.dispose(disposeOptions),
		[Symbol.asyncDispose]: () => graxia.dispose(),
	};
	mirrorSymbols(router, graxia);
	return router;
}
