import {
	definePlugin,
	getRequestId,
	type RequestState,
} from '@softistx/graxia';
import type { AnyRouterOptions } from './generation';
import { closeLog, openLog } from './hidden-log';

type OnUnexpected = AnyRouterOptions<object>['onUnexpected'];

/**
 * An internal plugin (see `createGeneration`): when an operation has run,
 * reports the subgraph errors the router hid that no field carried, which
 * core therefore never reports: those joined behind a coded first error, and
 * those that match no field. `onUnexpected` is the host's (through
 * `reporterOf`); without one the report goes to the console outside
 * production, as core's default does, and with `false` nowhere.
 *
 * Only the errors of the operation's own execution are watched: those of a
 * subscription's events, and of `@defer` / `@stream` chunks that arrive
 * after the first result, are not kept, so a long stream holds nothing.
 */
export function strayReports(onUnexpected: OnUnexpected) {
	return definePlugin({
		name: 'router:stray-reports',
		onExecute({ state, executeFn, setExecuteFn }) {
			if (onUnexpected === false) return;
			openLog(state);
			// Read once: the payload's `executeFn` would be this wrapper after `setExecuteFn`.
			setExecuteFn(async (args) => {
				try {
					return await executeFn(args);
				} finally {
					for (const error of closeLog(state))
						report(onUnexpected, error, state);
				}
			});
		},
	});
}

function report(
	onUnexpected: OnUnexpected,
	error: unknown,
	state: RequestState,
): void {
	const id = getRequestId(state);
	try {
		if (typeof onUnexpected === 'function')
			onUnexpected(error, {
				requestId: id,
				correlationId: id,
				phase: 'execution',
			});
		else if (process.env['NODE_ENV'] !== 'production')
			console.error(
				`[graxia] unexpected error (execution, request ${id})`,
				error,
			);
	} catch {
		// A failing reporter must not fail the operation, nor keep the next report.
	}
}
