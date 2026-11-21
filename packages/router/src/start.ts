import { type Graxia, GraxiaConfigError } from '@softistx/graxia';
import { signSubgraphToken } from '@softistx/graxia-federation/token';
import { composeAtStart } from './compose';
import type { Signer } from './executor/call';
import { type AnyRouterOptions, createGeneration } from './generation';

/** The first generation of a router: built at once over a supergraph, or once its subgraphs are composed. */
export interface Start<HostCtx extends object> {
	/** The instance behind the router; `undefined` while the subgraphs are being composed, and when that failed. */
	graxia: Graxia<HostCtx> | undefined;
	/** Why the router could not start, once it is known. */
	failure: unknown;
	/** Resolves to the instance; rejects with {@link Start.failure}. */
	readonly loaded: Promise<Graxia<HostCtx>>;
	/** What `router.ready` is. */
	readonly ready: Promise<void>;
}

/** The signer of the `keys` option: every call to a subgraph carries a token signed with the current key. */
function signerOf(keys: AnyRouterOptions<object>['keys']): Signer | undefined {
	if (keys === undefined) return undefined;
	if (typeof keys !== 'object' || keys === null)
		throw new GraxiaConfigError(
			'The keys option of createRouter must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		);
	return (name, body) => signSubgraphToken({ name, key: keys, body });
}

/** Tells `onUnexpected` why the router could not start, as core tells it of a failed `setup`. */
function report(
	onUnexpected: AnyRouterOptions<object>['onUnexpected'],
	error: unknown,
): void {
	if (onUnexpected === false) return;
	const info = {
		requestId: undefined,
		correlationId: undefined,
		phase: 'setup',
	} as const;
	try {
		if (onUnexpected) onUnexpected(error, info);
		else if (process.env['NODE_ENV'] !== 'production')
			console.error('[graxia] the router could not start', error);
	} catch {
		// A failing reporter must not turn into a second failure.
	}
}

/**
 * Starts a router. Over a `supergraph` the instance exists when this
 * returns. Over `subgraphs` alone the options are checked at once, then the
 * supergraph is composed in the background: `loaded` and `ready` resolve
 * when it is served, and reject with the reason when it cannot be.
 */
export function startRouter<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
	exposeErrors: boolean,
): Start<HostCtx> {
	const sign = signerOf(options.keys);
	// A key that cannot sign is known before the first call: it fails `ready`.
	const keysChecked = sign?.('router', '').then(() => {});
	keysChecked?.catch(() => {});
	const generate = (supergraph: string) =>
		createGeneration({ ...options, supergraph }, exposeErrors, sign).graxia;
	if (options.supergraph !== undefined) {
		const graxia = generate(options.supergraph);
		const ready = keysChecked
			? Promise.all([keysChecked, graxia.ready]).then(() => {})
			: graxia.ready;
		// Handled here, as core handles its own: never an unhandled rejection.
		ready.catch(() => {});
		return {
			graxia,
			failure: undefined,
			loaded: Promise.resolve(graxia),
			ready,
		};
	}
	const composed = composeAtStart(options, sign);
	const start: Start<HostCtx> = {
		graxia: undefined,
		failure: undefined,
		loaded: Promise.all([composed, keysChecked]).then(([supergraph]) => {
			start.graxia = generate(supergraph);
			return start.graxia;
		}),
		get ready() {
			return ready;
		},
	};
	const ready = start.loaded.then((graxia) => graxia.ready);
	ready.catch(() => {});
	start.loaded.catch((error: unknown) => {
		start.failure = error;
		report(options.onUnexpected, error);
	});
	return start;
}
