import { describe, expect, test } from 'bun:test';
import type { Router } from '../router-types';
import { createDevEvents } from './events';
import { DEV_HINT, serveDev } from './serve';

/** A router whose `serve` keeps the options it was given. */
function recordingRouter() {
	const seen: { options?: any } = {};
	const router = {
		serve(options: unknown) {
			seen.options = options;
			return {} as Bun.Server<never>;
		},
	} as unknown as Router;
	return { router, seen };
}

describe('serveDev', () => {
	test('hands the GraphiQL plugin the dev hint in the server context', () => {
		const { router, seen } = recordingRouter();
		serveDev(router, undefined, true, { port: 0, hostname: '127.0.0.1' });
		// The literal is the one of graphiql's own `DEV_HINT` (`packages/graphiql/src/options.ts`).
		expect(DEV_HINT).toBe('graxia.dev');
		expect(seen.options.serverContext['graxia.dev']).toEqual({
			explain: true,
			events: false,
		});
		expect(seen.options.routes).toBeUndefined();
	});

	test('mounts the event stream as a route and keeps it open', async () => {
		const { router, seen } = recordingRouter();
		const events = createDevEvents('/__graxia/dev/events');
		serveDev(router, events, false, { port: 0 });
		expect(seen.options.serverContext['graxia.dev'].events).toBe(
			'/__graxia/dev/events',
		);
		const handler = seen.options.routes['/__graxia/dev/events'];
		const timeouts: number[] = [];
		const request = new Request('http://x/__graxia/dev/events');
		const response: Response = handler(request, {
			timeout: (_: Request, seconds: number) => void timeouts.push(seconds),
		});
		expect(timeouts).toEqual([0]);
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		await response.body?.cancel();
	});
});
