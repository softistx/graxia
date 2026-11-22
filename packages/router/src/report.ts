import { SubgraphError } from './errors';
import { hiddenWith } from './forward';
import type { AnyRouterOptions } from './generation';

type OnUnexpected = AnyRouterOptions<object>['onUnexpected'];

/**
 * The `onUnexpected` the router hands core, over the host's: each subgraph
 * failure is reported once, and none is left out.
 *
 * - A call that failed throws the same {@link SubgraphError} at every field
 *   it was to resolve (each entity of one `_entities` call), and core reports
 *   each masked field: the repeats are dropped.
 * - A response that joined several errors the router does not forward throws
 *   the first at the field: the others are reported with it.
 *
 * Without a function (core's default reporter, or `false`) the option is
 * left as it is.
 */
export function reporterOf(onUnexpected: OnUnexpected): OnUnexpected {
	if (typeof onUnexpected !== 'function') return onUnexpected;
	const reported = new WeakSet<SubgraphError>();
	return (error, info) => {
		if (!(error instanceof SubgraphError)) return onUnexpected(error, info);
		if (reported.has(error)) return;
		reported.add(error);
		try {
			onUnexpected(error, info);
		} finally {
			for (const other of hiddenWith(error)) {
				try {
					onUnexpected(other, info);
				} catch {
					// A failing reporter must not keep the next failure from being reported.
				}
			}
		}
	};
}
