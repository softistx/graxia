import { beforeEach, describe, expect, test } from 'bun:test';
import { parse } from 'graphql';
import { definePlugin } from '../plugins/define';
import { createSchema } from '../schema/create-schema';
import { createGraxia } from './create-graxia';
import {
	DEFER,
	MULTIPART,
	make,
	parts,
	post,
	schema,
} from './incremental.test-util';

describe('@defer over multipart/mixed', () => {
	test('initial, deferred and last payload parse with meros', async () => {
		const response = await make().fetch(post(DEFER, MULTIPART));
		expect(response.headers.get('content-type')).toBe(
			'multipart/mixed; boundary="-"',
		);
		const payloads = await parts(response);
		expect(payloads).toHaveLength(2);
		expect(payloads[0]).toMatchObject({
			data: { hello: 'world', user: { name: 'Ada' } },
			hasNext: true,
		});
		expect(payloads[0].pending).toHaveLength(1);
		expect(payloads[1]).toMatchObject({
			incremental: [{ data: { slow: 'late' } }],
			completed: [{ id: payloads[0].pending[0].id }],
			hasNext: false,
		});
	});

	test('raw framing: boundary "-" and the closing boundary', async () => {
		const response = await make().fetch(post(DEFER, MULTIPART));
		const text = await response.text();
		expect(text.startsWith('\r\n---\r\ncontent-type: application/json')).toBe(
			true,
		);
		expect(text.endsWith('\r\n-----\r\n')).toBe(true);
	});

	test('a query without @defer under multipart Accept is plain JSON', async () => {
		const response = await make().fetch(post('{ hello }', MULTIPART));
		expect(response.headers.get('content-type')).toContain('application/json');
		expect(await response.json()).toEqual({ data: { hello: 'world' } });
	});

	test('a validation error under multipart Accept is plain JSON', async () => {
		const response = await make().fetch(post('{ nope }', MULTIPART));
		expect(response.headers.get('content-type')).toContain('application/json');
		expect(JSON.stringify(await response.json())).toContain('nope');
	});

	test('a batch is refused', async () => {
		const g = make({ batching: { limit: 2 } });
		const response = await g.fetch(
			new Request('http://x/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: MULTIPART },
				body: JSON.stringify([{ query: DEFER }]),
			}),
		);
		expect(response.status).toBe(400);
	});
});

describe('@stream', () => {
	test('initialCount 1 over an async generator', async () => {
		const response = await make().fetch(
			post('{ friends @stream(initialCount: 1) }', MULTIPART),
		);
		const payloads = await parts(response);
		expect(payloads[0].data).toEqual({ friends: ['ann'] });
		const items = payloads.flatMap((p) =>
			(p.incremental ?? []).flatMap((e: { items: string[] }) => e.items),
		);
		expect(items).toEqual(['bob', 'cat']);
		expect(payloads.at(-1).hasNext).toBe(false);
	});
});

describe('over server-sent events', () => {
	test('one next event per payload, then complete', async () => {
		const response = await make().fetch(post(DEFER, 'text/event-stream'));
		const text = await response.text();
		const events = text.split('\n\n').filter((e) => e.startsWith('event:'));
		expect(events.map((e) => e.split('\n')[0])).toEqual([
			'event: next',
			'event: next',
			'event: complete',
		]);
		const second = JSON.parse(
			(events[1] as string).split('data: ')[1] as string,
		);
		expect(second.incremental[0].data).toEqual({ slow: 'late' });
		expect(second.hasNext).toBe(false);
	});
});

describe('formats and options', () => {
	test('legacy format carries path and label', async () => {
		const response = await make({ incremental: { format: 'legacy' } }).fetch(
			post('{ user { name ... @defer(label: "L") { slow } } }', MULTIPART),
		);
		const payloads = await parts(response);
		expect(payloads[0]).toMatchObject({ hasNext: true });
		expect(payloads[0].pending).toBeUndefined();
		expect(payloads[1].incremental[0]).toMatchObject({
			data: { slow: 'late' },
			path: ['user'],
			label: 'L',
		});
	});

	test('an unknown format is a config error', () => {
		expect(() => make({ incremental: { format: 'x' as never } })).toThrow(
			'incremental.format',
		);
	});

	test('JSON Accept names the Accept to send', async () => {
		const response = await make().fetch(
			post(DEFER, 'application/graphql-response+json'),
		);
		expect(response.status).toBe(400);
		const body = JSON.stringify(await response.json());
		expect(body).toContain('INCREMENTAL_NOT_SUPPORTED');
		expect(body).toContain('multipart/mixed');
	});

	test('JSON listed before multipart/mixed (GraphiQL, Apollo) still streams @defer', async () => {
		const response = await make().fetch(
			post(DEFER, 'application/json, multipart/mixed'),
		);
		expect(response.headers.get('content-type')).toBe(
			'multipart/mixed; boundary="-"',
		);
		const payloads = await parts(response);
		expect(payloads).toHaveLength(2);
		expect(payloads[1]).toMatchObject({ hasNext: false });
	});

	test('a query that is not incremental keeps JSON under that Accept', async () => {
		const response = await make().fetch(
			post('{ hello }', 'application/json, multipart/mixed'),
		);
		expect(response.headers.get('content-type')).toContain('application/json');
		expect(await response.json()).toEqual({ data: { hello: 'world' } });
	});

	test('incremental: false keeps the refusal, even over multipart', async () => {
		const response = await make({ incremental: false }).fetch(
			post(DEFER, 'text/event-stream'),
		);
		expect(await response.text()).toContain('INCREMENTAL_NOT_SUPPORTED');
	});

	test('createSchema adds the two directives; a custom schema lacks them', async () => {
		expect(schema.getDirective('defer')).toBeDefined();
		expect(schema.getDirective('stream')).toBeDefined();
		const { buildSchema } = await import('graphql');
		const bare = buildSchema('type Query { a: String }');
		const response = await createGraxia({ schema: bare }).fetch(
			post('{ ... @defer { a } }', 'application/json'),
		);
		expect(JSON.stringify(await response.json())).toContain(
			'Unknown directive',
		);
	});
});

describe('refused before execution', () => {
	const calls = { bump: 0, user: 0, friends: 0 };
	const local = createSchema()({
		typeDefs: `
			type Query { hello: String user: User friends: [String!]! }
			type Mutation { bump: Counter }
			type User { name: String slow: String }
			type Counter { n: Int slow: String }
		`,
		resolvers: {
			Query: {
				hello: () => 'world',
				user: () => {
					calls.user++;
					return {};
				},
				friends: async function* () {
					calls.friends++;
					yield 'ann';
					yield 'bob';
				},
			},
			Mutation: {
				bump: () => {
					calls.bump++;
					return {};
				},
			},
			User: { name: () => 'Ada', slow: () => 'late' },
			Counter: { n: () => 1, slow: () => 'late' },
		},
	});
	const JSON_ACCEPT = 'application/json';
	const STRICT = 'application/graphql-response+json';
	const run = (
		query: string,
		accept = JSON_ACCEPT,
		extra: { variables?: object; operationName?: string } = {},
		options: Partial<Parameters<typeof createGraxia>[0]> = {},
	) =>
		make({ schema: local, ...options }).fetch(
			new Request('http://x/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept },
				body: JSON.stringify({ query, ...extra }),
			}),
		);
	const refused = async (response: Response) =>
		JSON.stringify(await response.json()).includes('INCREMENTAL_NOT_SUPPORTED');
	beforeEach(() => {
		calls.bump = calls.user = calls.friends = 0;
	});

	const MUTATION = 'mutation { bump { n ... @defer { slow } } }';

	test('a mutation with @defer is refused without running', async () => {
		const response = await run(MUTATION);
		expect(response.status).toBe(200);
		expect(await refused(response)).toBe(true);
		expect(calls.bump).toBe(0);
		const strict = await run(MUTATION, STRICT);
		expect(strict.status).toBe(400);
		expect(await refused(strict)).toBe(true);
		expect(calls.bump).toBe(0);
	});

	test('a query with @defer is refused without running', async () => {
		const response = await run('{ user { name ... @defer { slow } } }');
		expect(await refused(response)).toBe(true);
		expect(calls.user).toBe(0);
	});

	test('@defer(if: false) answers complete data', async () => {
		const response = await run(
			'{ user { name ... @defer(if: false) { slow } } }',
		);
		expect(await response.json()).toEqual({
			data: { user: { name: 'Ada', slow: 'late' } },
		});
		expect(calls.user).toBe(1);
	});

	test('if: $variable honours the value and the default', async () => {
		const q =
			'query Q($d: Boolean! = true) { user { name ... @defer(if: $d) { slow } } }';
		const off = await run(q, JSON_ACCEPT, { variables: { d: false } });
		expect(await refused(off)).toBe(false);
		expect(calls.user).toBe(1);
		calls.user = 0;
		expect(
			await refused(await run(q, JSON_ACCEPT, { variables: { d: true } })),
		).toBe(true);
		expect(await refused(await run(q))).toBe(true);
		expect(calls.user).toBe(0);
	});

	test('a fragment spread @defer and a nested @defer in a fragment are refused', async () => {
		const spread = '{ user { ...F @defer } } fragment F on User { name slow }';
		expect(await refused(await run(spread))).toBe(true);
		const nested =
			'{ user { ...G } } fragment G on User { name ... @defer { slow } }';
		expect(await refused(await run(nested))).toBe(true);
		expect(calls.user).toBe(0);
	});

	test('only the selected operation counts', async () => {
		const q = 'query A { hello } query B { user { ... @defer { slow } } }';
		const a = await run(q, JSON_ACCEPT, { operationName: 'A' });
		expect(await a.json()).toEqual({ data: { hello: 'world' } });
		const b = await run(q, JSON_ACCEPT, { operationName: 'B' });
		expect(await refused(b)).toBe(true);
		expect(calls.user).toBe(0);
	});

	test('@skip(if: true) on the deferred fragment answers', async () => {
		const response = await run(
			'{ user { name ... @defer @skip(if: true) { slow } } }',
		);
		expect(await response.json()).toEqual({ data: { user: { name: 'Ada' } } });
	});

	test('@stream is refused and the generator never starts', async () => {
		const response = await run('{ friends @stream(initialCount: 1) }');
		expect(await refused(response)).toBe(true);
		expect(calls.friends).toBe(0);
	});

	test('incremental: false refuses before execution, even over multipart', async () => {
		const response = await run(MUTATION, MULTIPART, {}, { incremental: false });
		expect(await refused(response)).toBe(true);
		expect(calls.bump).toBe(0);
	});

	test('a plugin that strips @defer from the document answers', async () => {
		const response = await run(
			'{ user { name ... @defer { slow } } }',
			JSON_ACCEPT,
			{},
			{
				plugins: [
					definePlugin({
						name: 'strip-defer',
						onExecute: ({ setExecuteFn, executeFn }) =>
							setExecuteFn((a) =>
								executeFn({ ...a, document: parse('{ user { name slow } }') }),
							),
					}),
				],
			},
		);
		expect(await response.json()).toEqual({
			data: { user: { name: 'Ada', slow: 'late' } },
		});
	});

	test('a wrapper that retries with a stripped document runs the mutation once and answers its data', async () => {
		const response = await run(
			MUTATION,
			JSON_ACCEPT,
			{},
			{
				plugins: [
					definePlugin({
						name: 'retry-stripped',
						onExecute: ({ setExecuteFn, executeFn }) =>
							setExecuteFn(async (a) => {
								const first = await executeFn(a);
								if (!('errors' in first)) return first;
								return executeFn({
									...a,
									document: parse('mutation { bump { n slow } }'),
								});
							}),
					}),
				],
			},
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			data: { bump: { n: 1, slow: 'late' } },
		});
		expect(calls.bump).toBe(1);
	});

	test("an after-hook's setResult replaces the refusal", async () => {
		const response = await run(
			MUTATION,
			JSON_ACCEPT,
			{},
			{
				plugins: [
					definePlugin({
						name: 'replace',
						onExecute: () => (after) =>
							after.setResult({ data: { replaced: true } } as never),
					}),
				],
			},
		);
		expect(await response.json()).toEqual({ data: { replaced: true } });
		expect(calls.bump).toBe(0);
	});

	test('@include(if: false) on the deferred fragment answers', async () => {
		const response = await run(
			'{ user { name ... @defer @include(if: false) { slow } } }',
		);
		expect(await response.json()).toEqual({ data: { user: { name: 'Ada' } } });
	});

	test('a batch entry is refused without running', async () => {
		const response = await make({
			schema: local,
			batching: { limit: 2 },
		}).fetch(
			new Request('http://x/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: JSON_ACCEPT },
				body: JSON.stringify([{ query: MUTATION }]),
			}),
		);
		expect(JSON.stringify(await response.json())).toContain(
			'INCREMENTAL_NOT_SUPPORTED',
		);
		expect(calls.bump).toBe(0);
	});
});
