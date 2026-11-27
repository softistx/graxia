import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from './index';
import { startStack } from './subscriptions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
const JOINED = 'subscription { userJoined { id name } }';

let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
afterAll(() => stack.stop());

function plainPost(router: ReturnType<typeof createRouter>) {
	return router.fetch(
		new Request('http://router.test/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: JOINED }),
		}),
	);
}

describe('a subscription sent as a plain POST', () => {
	test('is refused with a fix that speaks of the router', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
		});
		const response = await plainPost(router);
		const body = (await response.json()) as {
			errors: { message: string; extensions: Record<string, unknown> }[];
		};
		const error = body.errors[0];
		expect(error?.extensions['code']).toBe('SUBSCRIPTION_NOT_SUPPORTED');
		const fix = String(error?.extensions['fix']);
		expect(fix).toContain('router');
		expect(fix).toContain('text/event-stream');
		expect(fix).toContain('graphql-transport-ws');
		expect(fix).not.toContain('this server does not serve');
	});

	test('through router.execute carries the same fix', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
		});
		const result = await router.execute({ document: JOINED });
		expect(result.errors?.[0]?.extensions?.['code']).toBe(
			'SUBSCRIPTION_NOT_SUPPORTED',
		);
		expect(String(result.errors?.[0]?.extensions?.['fix'])).toContain('router');
	});

	test('keeps the message of the refusal, and leaves other refusals alone', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
		});
		const body = (await (await plainPost(router)).json()) as {
			errors: { message: string }[];
		};
		expect(body.errors[0]?.message).toContain('Subscriptions are served over');
		const result = await router.execute({ document: '{ nope }' });
		expect(String(result.errors?.[0]?.extensions?.['fix'])).not.toContain(
			'router serves',
		);
	});

	test('a host fix for the refusal wins', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
			subscriptions: { refusalFix: () => 'Use the gateway.' },
		});
		const result = await router.execute({ document: JOINED });
		expect(result.errors?.[0]?.extensions?.['fix']).toBe('Use the gateway.');
	});

	test('names only the transports that are on', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
			subscriptions: { ws: false },
		});
		const result = await router.execute({ document: JOINED });
		const fix = String(result.errors?.[0]?.extensions?.['fix']);
		expect(fix).toContain('text/event-stream');
		expect(fix).not.toContain('graphql-transport-ws');
	});
});
