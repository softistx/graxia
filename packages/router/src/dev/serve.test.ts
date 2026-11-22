import { describe, expect, test } from 'bun:test';
import type { Router } from '../router-types';
import { DEV_HINT, serveDev } from './serve';

describe('serveDev', () => {
	test('hands the GraphiQL plugin the dev hint in the server context', async () => {
		let seen: Record<string, unknown> | undefined;
		const router = {
			websocket: {},
			isUpgrade: () => false,
			fetch: (_request: Request, context: Record<string, unknown>) => {
				seen = context;
				return new Response('ok');
			},
		} as unknown as Router;
		const server = serveDev(router, undefined, true, {
			port: 0,
			hostname: '127.0.0.1',
		});
		try {
			await fetch(`http://127.0.0.1:${server.port}/graphql`);
		} finally {
			await server.stop(true);
		}
		// The literal is the one of graphiql's own `DEV_HINT` (`packages/graphiql/src/options.ts`).
		expect(DEV_HINT).toBe('graxia.dev');
		expect(seen?.['graxia.dev']).toEqual({ explain: true, events: false });
	});
});
