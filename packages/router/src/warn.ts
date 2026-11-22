import type { AnyRouterOptions } from './generation';

type OnUnexpected = AnyRouterOptions<object>['onUnexpected'];

/**
 * How the router says something is off without failing: through the host's
 * `onUnexpected` as an `Error` (phase `setup`), as core reports a failed
 * `setup`; without one, `console.warn` outside production; with `false`, not
 * at all. A failing reporter never turns the warning into a failure.
 */
export function warnerOf(
	onUnexpected: OnUnexpected,
): (message: string) => void {
	return (message) => {
		if (onUnexpected === false) return;
		try {
			if (onUnexpected)
				onUnexpected(new Error(message), {
					requestId: undefined,
					correlationId: undefined,
					phase: 'setup',
				});
			else if (process.env['NODE_ENV'] !== 'production')
				console.warn(`[graxia] ${message}`);
		} catch {
			// A failing reporter must not turn into a second failure.
		}
	};
}
