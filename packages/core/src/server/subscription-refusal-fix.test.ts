import { describe, expect, test } from 'bun:test';
import { createSchema } from '../schema/create-schema';
import { createGraxia } from './create-graxia';

const schema = createSchema()({
	typeDefs: `
		type Query { hello: String }
		type Subscription { tick: Int! }
	`,
	resolvers: { Query: { hello: () => 'world' } },
});

const post = (app: ReturnType<typeof createGraxia>) =>
	app.fetch(
		new Request('http://localhost/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: 'subscription { tick }' }),
		}),
	);

describe('subscriptions.refusalFix', () => {
	test('replaces the fix of the plain-POST refusal, told which transports are on', async () => {
		const seen: unknown[] = [];
		const app = createGraxia({
			schema,
			onUnexpected: false,
			subscriptions: {
				ws: false,
				refusalFix: (transports) => {
					seen.push(transports);
					return 'Ask the gateway.';
				},
			},
		});
		const body = (await (await post(app)).json()) as any;
		expect(body.errors[0].extensions.code).toBe('SUBSCRIPTION_NOT_SUPPORTED');
		expect(body.errors[0].extensions.fix).toBe('Ask the gateway.');
		expect(seen).toEqual([{ sse: true, ws: false }]);
	});

	test('keeps the message, and the default fix without the option', async () => {
		const app = createGraxia({ schema, onUnexpected: false });
		const body = (await (await post(app)).json()) as any;
		expect(body.errors[0].message).toContain('Subscriptions are served over');
		expect(body.errors[0].extensions.fix).toContain('text/event-stream');
	});

	test('a function that throws or returns no text leaves the default fix', async () => {
		const app = createGraxia({
			schema,
			onUnexpected: false,
			subscriptions: {
				refusalFix: () => {
					throw new Error('boom');
				},
			},
		});
		const body = (await (await post(app)).json()) as any;
		expect(body.errors[0].extensions.fix).toContain('text/event-stream');
	});
});
