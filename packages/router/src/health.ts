import { GraxiaConfigError } from '@softistx/graxia';
import { shown } from './resolve';

/** The `health` option of `createRouter`: where the two probes answer. */
export interface HealthOptions {
	/** The liveness probe: `200` while the process is up. `/healthz` by default. */
	livePath?: string;
	/** The readiness probe: `200` while a supergraph is loaded and serving, `503` before the first one and while disposing. `/readyz` by default. */
	readyPath?: string;
	/**
	 * How long a disposing router keeps listening, so that `readyPath` answers
	 * `503` (`disposing`) and a load balancer stops sending it traffic before
	 * the listener closes, in milliseconds. `1000` by default, `0` closes at once.
	 */
	drainDelayMs?: number;
}

/** The paths of the probes once checked. */
export interface Health {
	readonly livePath: string;
	readonly readyPath: string;
	readonly drainDelayMs: number;
}

export const DEFAULT_DRAIN_DELAY_MS = 1000;
const MAX_DRAIN_DELAY_MS = 60_000;

export const DEFAULT_LIVE_PATH = '/healthz';
export const DEFAULT_READY_PATH = '/readyz';

/** What a probe needs to know of the router: whether a generation serves, and whether it is being disposed of. */
export interface Readiness {
	readonly active: unknown;
	readonly closed: boolean;
}

function pathOf(option: string, value: unknown, fallback: string): string {
	if (value === undefined) return fallback;
	if (typeof value !== 'string' || !/^\/[\w\-./~]*$/.test(value))
		throw new GraxiaConfigError(
			`health.${option} must be a path that starts with "/", such as ${fallback}; got ${shown(value)}.`,
		);
	return value;
}

/** Checks the `health` option: `undefined` when it is off (the default), the two paths otherwise. */
export function resolveHealth(
	option: boolean | HealthOptions | undefined,
): Health | undefined {
	if (option === undefined || option === false) return undefined;
	if (typeof option !== 'object' && option !== true)
		throw new GraxiaConfigError(
			'health must be true, false or an object such as { livePath: "/healthz", readyPath: "/readyz" }.',
		);
	const given = option === true ? {} : option;
	const livePath = pathOf('livePath', given.livePath, DEFAULT_LIVE_PATH);
	const readyPath = pathOf('readyPath', given.readyPath, DEFAULT_READY_PATH);
	if (livePath === readyPath)
		throw new GraxiaConfigError(
			`health.livePath and health.readyPath must differ; both are ${shown(livePath)}.`,
		);
	const drainDelayMs = given.drainDelayMs ?? DEFAULT_DRAIN_DELAY_MS;
	if (
		!Number.isInteger(drainDelayMs) ||
		drainDelayMs < 0 ||
		drainDelayMs > MAX_DRAIN_DELAY_MS
	)
		throw new GraxiaConfigError(
			`health.drainDelayMs must be a whole number of milliseconds from 0 to ${MAX_DRAIN_DELAY_MS}, such as 1000; got ${shown(drainDelayMs)}.`,
		);
	return { livePath, readyPath, drainDelayMs };
}

function answer(status: number, body: object, method: string): Response {
	return new Response(method === 'HEAD' ? null : JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json',
			'cache-control': 'no-store',
		},
	});
}

/**
 * The answer of a probe, or `undefined` for any other request. Probes bypass
 * the GraphQL pipeline: no CSRF header, no limits, nothing a client could
 * make them refuse.
 */
export function probeAnswer(
	health: Health | undefined,
	router: Readiness,
	request: Request,
): Response | undefined {
	if (!health) return undefined;
	const { pathname } = new URL(request.url);
	if (pathname !== health.livePath && pathname !== health.readyPath)
		return undefined;
	const { method } = request;
	if (method !== 'GET' && method !== 'HEAD')
		return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
	if (pathname === health.livePath)
		return answer(200, { status: 'ok' }, method);
	if (router.closed)
		return answer(503, { status: 'unavailable', reason: 'disposing' }, method);
	if (!router.active)
		return answer(503, { status: 'unavailable', reason: 'starting' }, method);
	return answer(200, { status: 'ready' }, method);
}
