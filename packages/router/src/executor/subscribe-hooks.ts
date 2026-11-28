import type { After, PhasedCall } from '../plugins/run';
import type { SubgraphFetch } from '../plugins/types';
import type { SubgraphResult } from './response';
import type { SubscribeOptions, SubscribeRequest } from './subscribe';

/** What the `signal` of the request hooks stands for, one per run of them. */
export interface HookScope {
	controller: AbortController;
}

/** Cuts the hooks' signal when the opening of the upstream is cut: its timeout, or the upstream closing. */
export function onOpening(scope: HookScope): (signal: AbortSignal) => void {
	// The controller of the run of hooks this opening follows: a later reopening has its own.
	const { controller } = scope;
	return (signal) =>
		signal.addEventListener('abort', () => controller.abort(signal.reason), {
			once: true,
		});
}

/** Runs the `onSubgraphRequest` hooks once; a hook that answered in place of the subgraph gives its result. */
export async function runRequestHooks(
	options: SubscribeOptions,
	request: SubscribeRequest,
	call: PhasedCall,
	headers: Headers,
	afters: After[],
	fetchOf: { send: SubgraphFetch },
	scope: HookScope,
): Promise<SubgraphResult | undefined> {
	const { via, phases } = options;
	// As the signal of a call over http: aborted when the client leaves or the router's timeout fires.
	scope.controller = new AbortController();
	const hookSignal = request.client
		? AbortSignal.any([request.client, scope.controller.signal])
		: scope.controller.signal;
	let responded: SubgraphResult | undefined;
	for (const hook of phases.hooks.onSubgraphRequest) {
		const returned = await hook.run({
			subgraph: options.subgraph,
			url: options.url,
			document: request.document,
			variables: request.variables,
			operationType: request.operationType,
			transport: via.kind,
			headers,
			body: request.body,
			signal: hookSignal,
			attempt: 1,
			state: call.state,
			get fetch() {
				return fetchOf.send;
			},
			setFetch(fetch) {
				fetchOf.send = fetch;
			},
			respond(result) {
				responded = result;
			},
		});
		if (typeof returned === 'function') afters.push(returned);
		if (responded) return responded;
	}
	return undefined;
}
