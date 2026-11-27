import { definePlugin } from '@softistx/graxia';
import { strayHidden } from './forward';
import type { AnyRouterOptions } from './generation';

type OnUnexpected = AnyRouterOptions<object>['onUnexpected'];

/**
 * An internal plugin (see `createGeneration`): when an operation has run,
 * reports the subgraph errors the router hid that no field carried, which
 * core therefore never reports: those joined behind a coded first error, and
 * those that match no field. `onUnexpected` is the host's (through
 * `reporterOf`); without one the report goes to the console outside
 * production, as core's default does, and with `false` nowhere.
 */
export function strayReports(onUnexpected: OnUnexpected) {
	return definePlugin({
		name: 'router:stray-reports',
		onExecute({ state, executeFn, setExecuteFn }) {
			if (onUnexpected === false) return;
			// Read once: the payload's `executeFn` would be this wrapper after `setExecuteFn`.
			setExecuteFn(async (args) => {
				try {
					return await executeFn(args);
				} finally {
					for (const error of strayHidden(state)) report(onUnexpected, error);
				}
			});
		},
	});
}

function report(onUnexpected: OnUnexpected, error: unknown): void {
	try {
		if (typeof onUnexpected === 'function')
			onUnexpected(error, {
				requestId: undefined,
				correlationId: undefined,
				phase: 'execution',
			});
		else if (process.env['NODE_ENV'] !== 'production')
			console.error('[graxia] unexpected error (execution)', error);
	} catch {
		// A failing reporter must not fail the operation, nor keep the next report.
	}
}
