import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { createStateKey, exposedError } from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { fromEnvelop } from '@softistx/graxia-envelop';
import { defineRouterPlugin } from './define';
import { phaseHarness } from './harness.test-util';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

describe('per-request state', () => {
	test('what onRequest wrote is read in every phase of the operation', async () => {
		const tenantKey = createStateKey<string>('tenant');
		const read: string[] = [];
		const tenant = defineRouterPlugin({
			name: 'tenant',
			onRequest: ({ request, state }) => {
				state.set(tenantKey, request.headers.get('x-tenant') ?? 'none');
			},
			onPlan: ({ state, kind }) => {
				read.push(`plan ${kind} ${state.require(tenantKey)}`);
			},
			onSubgraphRequest: ({ state, subgraph, headers }) => {
				read.push(`request ${subgraph} ${state.require(tenantKey)}`);
				headers.set('x-tenant', state.require(tenantKey));
			},
			onSubgraphResponse: ({ state, subgraph }) => {
				read.push(`response ${subgraph} ${state.require(tenantKey)}`);
			},
		});
		await using router = await routerWith([tenant]);
		const { data } = await createTestClient(router).query(
			'{ latestReview { author { name } } }',
			{ headers: { 'x-tenant': 'acme' } },
		);
		expect(data).toEqual({ latestReview: { author: { name: 'Ada' } } });
		expect(read).toEqual([
			'plan root acme',
			'request reviews acme',
			'response reviews acme',
			'plan entity acme',
			'request users acme',
			'response users acme',
		]);
		expect(fx.calls.map((call) => call.headers.get('x-tenant'))).toEqual([
			'acme',
			'acme',
		]);
	});

	test('a phase writes what a later phase and a core hook read', async () => {
		const callsKey = createStateKey<string[]>('calls');
		const counted: string[][] = [];
		const count = defineRouterPlugin({
			name: 'count',
			onSubgraphRequest: ({ state, subgraph }) => {
				state.set(callsKey, [...(state.get(callsKey) ?? []), subgraph]);
			},
			onExecute:
				({ state }) =>
				() => {
					counted.push(state.get(callsKey) ?? []);
				},
		});
		await using router = await routerWith([count]);
		await router.execute({ document: '{ latestReview { author { name } } }' });
		expect(counted).toEqual([['reviews', 'users']]);
	});

	test('two operations at once keep their own state', async () => {
		const whoKey = createStateKey<string>('who');
		const sent: string[] = [];
		const who = defineRouterPlugin({
			name: 'who',
			onRequest: ({ request, state }) => {
				state.set(whoKey, request.headers.get('x-who') ?? 'none');
			},
			onSubgraphRequest: async ({ state, subgraph }) => {
				await Bun.sleep(state.require(whoKey) === 'a' ? 10 : 0);
				sent.push(`${state.require(whoKey)} ${subgraph}`);
			},
		});
		await using router = await routerWith([who]);
		const client = createTestClient(router);
		await Promise.all([
			client.query('{ me { name } }', { headers: { 'x-who': 'a' } }),
			client.query('{ products { name } }', { headers: { 'x-who': 'b' } }),
		]);
		expect(sent.sort()).toEqual(['a users', 'b products']);
	});

	test('each operation of a batch has its own state and its own plan steps', async () => {
		const stepsKey = createStateKey<string[]>('steps');
		const perState = new Map<object, string[]>();
		const steps = defineRouterPlugin({
			name: 'steps',
			onPlan: ({ state, kind, typeName }) => {
				const seen = [...(state.get(stepsKey) ?? []), `${kind} ${typeName}`];
				state.set(stepsKey, seen);
				perState.set(state, seen);
			},
		});
		await using router = await routerWith([steps], { batching: true });
		const query = '{ me { reviews { product { name } } } }';
		const response = await router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify([{ query }, { query }]),
			}),
		);
		const results = (await response.json()) as { errors?: unknown }[];
		expect(results).toHaveLength(2);
		expect(results.map((result) => result.errors)).toEqual([
			undefined,
			undefined,
		]);
		// The same document twice: each operation still reports each of its steps once.
		expect([...perState.values()]).toEqual([
			['root Query', 'entity User', 'entity Product'],
			['root Query', 'entity User', 'entity Product'],
		]);
	});
});

describe('a hook that throws', () => {
	test('an exposedError reaches the client; the after-hooks before it still run', async () => {
		const log: string[] = [];
		const outer = defineRouterPlugin({
			name: 'outer',
			onSubgraphRequest: () => (done) => {
				log.push(
					`after: ${done.error instanceof Error ? done.error.message : 'none'}`,
				);
			},
		});
		const quota = defineRouterPlugin({
			name: 'quota',
			onSubgraphRequest: () => {
				throw exposedError('RATE_LIMITED', 'Too many calls.', {
					fix: 'Wait a minute.',
				});
			},
		});
		await using router = await routerWith([outer, quota]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(data).toEqual({ me: null });
		expect(errors?.[0]?.message).toBe('Too many calls.');
		expect(errors?.[0]?.extensions?.['code']).toBe('RATE_LIMITED');
		expect(log).toEqual(['after: Too many calls.']);
		expect(fx.calls).toEqual([]);
	});

	test('any other error is masked and handed to onUnexpected', async () => {
		const unexpected: unknown[] = [];
		const broken = defineRouterPlugin({
			name: 'broken',
			onSubgraphResponse: () => {
				throw new Error('the cache is down');
			},
		});
		await using router = await routerWith([broken], {
			maskErrors: true,
			onUnexpected: (error: unknown) => {
				unexpected.push(error);
			},
		});
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(JSON.stringify(result)).not.toContain('cache');
		expect(unexpected).toHaveLength(1);
		expect((unexpected[0] as Error).message).toBe('the cache is down');
	});

	test('an after-hook that throws is masked too', async () => {
		const unexpected: unknown[] = [];
		const broken = defineRouterPlugin({
			name: 'broken',
			onSubgraphRequest: () => () => {
				throw new Error('the ledger is down');
			},
		});
		await using router = await routerWith([broken], {
			maskErrors: true,
			onUnexpected: (error: unknown) => {
				unexpected.push(error);
			},
		});
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(JSON.stringify(result)).not.toContain('ledger');
		expect(unexpected.map((error) => (error as Error).message)).toEqual([
			'the ledger is down',
		]);
		// The call was made: only its result is lost.
		expect(fx.calls.map((call) => call.subgraph)).toEqual(['users']);
	});
});

describe('the plugins a router takes', () => {
	test('a router plugin, a graxia plugin and Envelop plugins, side by side', async () => {
		const log: string[] = [];
		const envelop = fromEnvelop([
			{
				onExecute() {
					log.push('envelop:execute');
				},
			},
		]);
		const plain = {
			name: 'plain',
			onContext: () => {
				log.push('plain:context');
				return {};
			},
		};
		const phased = defineRouterPlugin({
			name: 'phased',
			onSubgraphRequest: ({ subgraph }) => {
				log.push(`phased:${subgraph}`);
			},
		});
		await using router = await routerWith([plain, envelop, phased]);
		const { data } = await router.execute({ document: '{ me { name } }' });
		expect(data).toEqual({ me: { name: 'Ada' } });
		expect(log).toEqual(['plain:context', 'envelop:execute', 'phased:users']);
	});

	test('without a router phase the calls are what they were', async () => {
		await using router = await routerWith([
			{ name: 'plain', onContext: () => ({}) },
		]);
		const { data } = await router.execute({
			document: '{ latestReview { author { name } } }',
		});
		expect(data).toEqual({ latestReview: { author: { name: 'Ada' } } });
		expect(fx.calls.map((call) => call.subgraph)).toEqual(['reviews', 'users']);
	});
});
