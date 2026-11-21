import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { print } from 'graphql';
import { defineRouterPlugin } from './define';
import { phaseHarness } from './harness.test-util';
import type { RouterPlugin, SubgraphFetch } from './types';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A plugin that logs each phase it sees under its name. */
function logging(
	name: string,
	log: string[],
	enforce?: 'pre' | 'post',
): RouterPlugin {
	return defineRouterPlugin({
		name,
		enforce,
		onSubgraphRequest: () => {
			log.push(`${name}:request`);
			return () => {
				log.push(`${name}:after`);
			};
		},
		onSubgraphResponse: () => {
			log.push(`${name}:response`);
		},
		onSubgraphError: () => {
			log.push(`${name}:error`);
		},
	});
}

describe('order', () => {
	test('pre, then the others, then post; the after-hooks in reverse', async () => {
		const log: string[] = [];
		await using router = await routerWith([
			logging('late', log, 'post'),
			logging('mid', log),
			logging('first', log, 'pre'),
		]);
		const { data } = await router.execute({ document: '{ me { name } }' });
		expect(data).toEqual({ me: { name: 'Ada' } });
		expect(log).toEqual([
			'first:request',
			'mid:request',
			'late:request',
			'first:response',
			'mid:response',
			'late:response',
			'late:after',
			'mid:after',
			'first:after',
		]);
	});

	test('the phases run once per call: the root fetch, then the entity fetch', async () => {
		const seen: string[] = [];
		const plugin = defineRouterPlugin({
			name: 'seen',
			onSubgraphRequest: ({ subgraph, operationType, attempt }) => {
				seen.push(`${subgraph} ${operationType} ${attempt}`);
			},
		});
		await using router = await routerWith([plugin]);
		const { data } = await router.execute({
			document: '{ latestReview { author { name } } }',
		});
		expect(data).toEqual({ latestReview: { author: { name: 'Ada' } } });
		expect(seen).toEqual(['reviews query 1', 'users query 1']);
	});
});

describe('onSubgraphRequest', () => {
	test('reads the call and changes its headers', async () => {
		const read: unknown[] = [];
		const plugin = defineRouterPlugin({
			name: 'tenant',
			onSubgraphRequest: (call) => {
				read.push({
					subgraph: call.subgraph,
					url: call.url,
					document: oneLine(print(call.document)),
					variables: call.variables,
					accept: call.headers.get('accept'),
					aborted: call.signal.aborted,
				});
				call.headers.set('x-tenant', 'acme');
				call.headers.delete('accept');
			},
		});
		await using router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(read).toEqual([
			{
				subgraph: 'users',
				url: 'http://graxia.local/graphql',
				document: '{ me { __typename name id } }',
				variables: {},
				accept: 'application/graphql-response+json, application/json',
				aborted: false,
			},
		]);
		expect(fx.calls).toHaveLength(1);
		expect(fx.calls[0]?.headers.get('x-tenant')).toBe('acme');
		expect(fx.calls[0]?.headers.get('content-type')).toBe('application/json');
	});

	test('respond answers in place of the subgraph and ends the stage', async () => {
		const log: string[] = [];
		const done: unknown[] = [];
		const cache = defineRouterPlugin({
			name: 'cache',
			onSubgraphRequest: ({ respond }) => {
				respond({
					data: { me: { __typename: 'User', id: 'u1', name: 'Kept' } },
				});
				return (ended) => {
					done.push(ended);
				};
			},
		});
		await using router = await routerWith([cache, logging('after', log)]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(errors).toBeUndefined();
		expect(data).toEqual({ me: { name: 'Kept' } });
		expect(fx.calls).toEqual([]);
		expect(log).toEqual([]);
		expect(done).toEqual([
			{
				result: {
					data: { me: { __typename: 'User', id: 'u1', name: 'Kept' } },
				},
				error: undefined,
				retried: false,
			},
		]);
	});

	test('setFetch replaces what sends the call; fetch reads the one before', async () => {
		const sent: string[] = [];
		const wrap = (name: string) =>
			defineRouterPlugin({
				name,
				onSubgraphRequest: ({ fetch, setFetch }) => {
					setFetch(async (url, init) => {
						sent.push(`${name} ${url}`);
						return fetch(url, init);
					});
				},
			});
		await using router = await routerWith([wrap('inner'), wrap('outer')]);
		const { data } = await router.execute({ document: '{ me { name } }' });
		expect(data).toEqual({ me: { name: 'Ada' } });
		expect(sent).toEqual([
			'outer http://graxia.local/graphql',
			'inner http://graxia.local/graphql',
		]);
		expect(fx.calls).toHaveLength(1);
	});

	test('the after-hook reads the result of the call', async () => {
		const done: unknown[] = [];
		const plugin = defineRouterPlugin({
			name: 'timing',
			onSubgraphRequest: () => (ended) => {
				done.push(ended);
			},
		});
		await using router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(done).toEqual([
			{
				result: { data: { me: { __typename: 'User', id: 'u1', name: 'Ada' } } },
				error: undefined,
				retried: false,
			},
		]);
	});
});

describe('onSubgraphResponse', () => {
	test('reads the status, the headers and the result', async () => {
		const read: unknown[] = [];
		const plugin = defineRouterPlugin({
			name: 'reader',
			onSubgraphResponse: (response) => {
				read.push({
					subgraph: response.subgraph,
					status: response.status,
					type: response.headers.get('content-type')?.split(';')[0],
					result: response.result,
					timed: response.durationMs >= 0,
				});
			},
		});
		await using router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(read).toEqual([
			{
				subgraph: 'users',
				status: 200,
				type: 'application/graphql-response+json',
				result: { data: { me: { __typename: 'User', id: 'u1', name: 'Ada' } } },
				timed: true,
			},
		]);
	});

	test('setResult replaces the result; a later hook reads the replaced one', async () => {
		const later: unknown[] = [];
		const upper = defineRouterPlugin({
			name: 'upper',
			onSubgraphResponse: ({ setResult }) => {
				setResult({
					data: { me: { __typename: 'User', id: 'u1', name: 'ADA' } },
				});
			},
		});
		const reader = defineRouterPlugin({
			name: 'reader',
			onSubgraphResponse: ({ result }) => {
				later.push(result.data);
			},
		});
		await using router = await routerWith([upper, reader]);
		const { data } = await router.execute({ document: '{ me { name } }' });
		expect(data).toEqual({ me: { name: 'ADA' } });
		expect(later).toEqual([
			{ me: { __typename: 'User', id: 'u1', name: 'ADA' } },
		]);
	});

	test("the errors a plugin puts in a result are forwarded like a subgraph's", async () => {
		const plugin = defineRouterPlugin({
			name: 'refuse',
			onSubgraphResponse: ({ setResult }) => {
				setResult({
					data: { me: null },
					errors: [
						{
							message: 'Not for you.',
							path: ['me'],
							extensions: { code: 'FORBIDDEN' },
						},
					],
				});
			},
		});
		await using router = await routerWith([plugin]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(data).toEqual({ me: null });
		expect(errors?.[0]?.message).toBe('Not for you.');
		expect(errors?.[0]?.extensions?.['code']).toBe('FORBIDDEN');
		expect(errors?.[0]?.extensions?.['subgraph']).toBe('users');
	});
});

/** A `fetch` that fails `times` times, then calls the one it wraps. */
function flaky(times: number, inner: SubgraphFetch): SubgraphFetch {
	let left = times;
	return async (url, init) => {
		if (left > 0) {
			left -= 1;
			throw new Error('connection reset');
		}
		return inner(url, init);
	};
}

describe('onSubgraphError', () => {
	test('retry sends the call again, through every phase', async () => {
		const log: string[] = [];
		let send: SubgraphFetch | undefined;
		const retry = defineRouterPlugin({
			name: 'retry',
			onSubgraphRequest: ({ attempt, fetch, setFetch }) => {
				send ??= flaky(1, fetch);
				setFetch(send);
				log.push(`request ${attempt}`);
				return ({ error, retried, result }) => {
					log.push(
						`after ${attempt}: ${retried ? 'retried' : 'ended'}, ${
							error instanceof Error
								? error.message
								: result
									? 'result'
									: 'nothing'
						}`,
					);
				};
			},
			onSubgraphError: ({ subgraph, error, attempt, operationType, retry }) => {
				log.push(
					`error ${attempt}: ${subgraph} ${operationType} ${error.code}`,
				);
				retry();
			},
			onSubgraphResponse: () => {
				log.push('response');
			},
		});
		await using router = await routerWith([retry]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(errors).toBeUndefined();
		expect(data).toEqual({ me: { name: 'Ada' } });
		expect(log).toEqual([
			'request 1',
			'error 1: users query SUBGRAPH_UNAVAILABLE',
			'after 1: retried, The users subgraph could not be reached in process.',
			'request 2',
			'response',
			'after 2: ended, result',
		]);
		expect(fx.calls).toHaveLength(1);
	});

	test('a call is sent five times at most: retry is then ignored and the error stands', async () => {
		const attempts: number[] = [];
		const stubborn = defineRouterPlugin({
			name: 'stubborn',
			onSubgraphRequest: ({ setFetch }) => {
				setFetch(async () => {
					throw new Error('connection reset');
				});
			},
			onSubgraphError: ({ attempt, retry }) => {
				attempts.push(attempt);
				retry();
			},
		});
		await using router = await routerWith([stubborn]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(attempts).toEqual([1, 2, 3, 4, 5]);
		expect(data).toEqual({ me: null });
		expect(errors?.[0]?.extensions?.['code']).toBe('SUBGRAPH_UNAVAILABLE');
		expect(errors?.[0]?.extensions?.['subgraph']).toBe('users');
	});

	test('setResult answers in place of the subgraph; the first hook that decides ends the stage', async () => {
		const log: string[] = [];
		const down = defineRouterPlugin({
			name: 'down',
			onSubgraphRequest: ({ setFetch }) => {
				setFetch(async () => {
					throw new Error('connection reset');
				});
			},
		});
		const fallback = defineRouterPlugin({
			name: 'fallback',
			onSubgraphError: ({ setResult }) => {
				setResult({
					data: { me: { __typename: 'User', id: 'u1', name: 'Stale' } },
				});
			},
		});
		await using router = await routerWith([
			down,
			logging('before', log, 'pre'),
			fallback,
			logging('after', log, 'post'),
		]);
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(errors).toBeUndefined();
		expect(data).toEqual({ me: { name: 'Stale' } });
		expect(log).toEqual([
			'before:request',
			'after:request',
			'before:error',
			'after:after',
			'before:after',
		]);
	});

	test('an error no hook handles reaches the client as without plugins', async () => {
		const seen: string[] = [];
		const watch = defineRouterPlugin({
			name: 'watch',
			onSubgraphError: ({ error }) => {
				seen.push(`${error.code} ${error.subgraph}`);
			},
		});
		await using router = await routerWith([watch], { subgraphTimeoutMs: 20 });
		fx.knobs.slowMs = 300;
		const { data, errors } = await router.execute({ document: '{ slow }' });
		expect(seen).toEqual(['SUBGRAPH_TIMEOUT users']);
		expect(data).toEqual({ slow: null });
		expect(errors?.[0]?.message).toBe(
			'The users subgraph did not answer within 20 ms.',
		);
		expect(errors?.[0]?.extensions?.['code']).toBe('SUBGRAPH_TIMEOUT');
	});
});
