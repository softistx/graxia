import { GraxiaConfigError } from '@softistx/graxia';
import type { AnyRouterOptions } from './generation';

export const DISPOSED =
	'The router was disposed before it composed its subgraphs: create it again.';

/** Tells `onUnexpected` why the router could not start or reload, as core tells it of a failed `setup`. */
export function report(
	onUnexpected: AnyRouterOptions<object>['onUnexpected'],
	error: unknown,
	what = 'could not start',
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
			console.error(`[graxia] the router ${what}`, error);
	} catch {
		// A failing reporter must not turn into a second failure.
	}
}

/** What a member that needs the supergraph throws before it is served: why the start failed, or that it has not started. */
export function notStartedError(failure: unknown, member: string): unknown {
	return (
		failure ??
		new GraxiaConfigError(
			`The router has not started yet: await router.ready before using router.${member}.`,
		)
	);
}
