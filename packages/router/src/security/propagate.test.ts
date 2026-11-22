import { afterAll, describe, expect, test } from 'bun:test';
import { definePlugin, GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { forbidSockets, inProcessFixture } from '../in-process.test-util';
import type { RouterOptions } from '../options';
import { defineRouterPlugin } from '../plugins/define';

const allowSockets = forbidSockets();
/** Each subgraph answers with two cookies and a tag of its own. */
const answering = (name: string) =>
	definePlugin({
		name: 'answering',
		onRequest({ responseHeaders }) {
			responseHeaders.append('set-cookie', `${name}-a=1; Path=/`);
			responseHeaders.append('set-cookie', `${name}-b=2; Path=/`);
			responseHeaders.set('x-tag', name);
		},
	});
const fx = inProcessFixture({
	plugins: {
		users: [answering('users')],
		products: [answering('products')],
		reviews: [answering('reviews')],
	},
});
afterAll(async () => {
	await fx.dispose();
	allowSockets();
});

type Own = Pick<RouterOptions, 'propagate' | 'plugins'>;

/** A ready router over the three apps; the calls of its start are forgotten. */
async function routerWith(options: Own = {}) {
	const router = createRouter({
		subgraphs: { users: fx.users, products: fx.products, reviews: fx.reviews },
		onUnexpected: false,
		...options,
	});
	await router.ready;
	fx.reset();
	return router;
}

const CLIENT = {
	'content-type': 'application/json',
	authorization: 'Bearer client',
	cookie: 'session=1',
	'x-request-id': 'from-the-client',
	'x-tenant': 'acme',
	'x-graxia-subgraph-token': 'forged',
};

/** One HTTP request to the router that reaches reviews, then users and products. */
function post(
	router: { fetch(request: Request): Response | Promise<Response> },
	headers: Record<string, string> = CLIENT,
) {
	return router.fetch(
		new Request('http://router.local/graphql', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				query: '{ latestReview { author { name } product { name } } }',
			}),
		}),
	);
}

/** What each subgraph received of `name`, by subgraph. */
const received = (name: string) =>
	Object.fromEntries(
		fx.calls.map((call) => [call.subgraph, call.headers.get(name)]),
	);

describe('request headers', () => {
	test('by default nothing of the client reaches a subgraph, and each call carries the router id', async () => {
		await using router = await routerWith();
		const response = await post(router);
		expect(((await response.json()) as { errors?: unknown }).errors).toBe(
			undefined,
		);
		expect(fx.calls.map((call) => call.subgraph).sort()).toEqual([
			'products',
			'reviews',
			'users',
		]);
		const id = response.headers.get('x-request-id');
		expect(id).toBeString();
		expect(id).not.toBe('from-the-client');
		for (const call of fx.calls)
			expect(Object.fromEntries(call.headers)).toEqual({
				accept: 'application/graphql-response+json, application/json',
				'content-type': 'application/json',
				'x-request-id': id as string,
			});
	});

	test('headers go to every subgraph, perSubgraph adds to one', async () => {
		await using router = await routerWith({
			propagate: {
				headers: ['Authorization'],
				perSubgraph: { users: { headers: ['cookie', 'x-tenant'] } },
			},
		});
		await post(router);
		expect(received('authorization')).toEqual({
			users: 'Bearer client',
			products: 'Bearer client',
			reviews: 'Bearer client',
		});
		expect(received('cookie')).toEqual({
			users: 'session=1',
			products: null,
			reviews: null,
		});
		expect(received('x-tenant')).toMatchObject({
			users: 'acme',
			reviews: null,
		});
	});

	test('a header the client names in connection is hop-by-hop: not forwarded', async () => {
		await using router = await routerWith({
			propagate: { headers: ['x-tenant', 'authorization'] },
		});
		await post(router, { ...CLIENT, connection: 'close, X-Tenant' });
		expect(received('x-tenant')).toMatchObject({ users: null, reviews: null });
		expect(received('authorization')).toMatchObject({ users: 'Bearer client' });
	});

	test('the client headers are a snapshot: a later edit of the request is not forwarded', async () => {
		await using router = await routerWith({
			propagate: { headers: ['authorization'] },
			plugins: [
				definePlugin({
					name: 'late-edit',
					onExecute({ request }) {
						request.headers.set('authorization', 'Bearer edited-later');
					},
				}),
			],
		});
		await post(router);
		expect(received('authorization')).toMatchObject({
			users: 'Bearer client',
			reviews: 'Bearer client',
		});
	});

	test('a host hook reads what was forwarded, and can remove it', async () => {
		const seen: (string | null)[] = [];
		await using router = await routerWith({
			propagate: { headers: ['authorization'] },
			plugins: [
				defineRouterPlugin({
					name: 'strip',
					enforce: 'pre',
					onSubgraphRequest({ subgraph, headers }) {
						seen.push(headers.get('authorization'));
						if (subgraph === 'reviews') headers.delete('authorization');
					},
				}),
			],
		});
		await post(router);
		expect(seen).toEqual(['Bearer client', 'Bearer client', 'Bearer client']);
		expect(received('authorization')).toMatchObject({
			users: 'Bearer client',
			reviews: null,
		});
	});

	test('an operation without an HTTP request of a client forwards nothing', async () => {
		await using router = await routerWith({
			propagate: { headers: ['authorization'] },
		});
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
		expect(received('authorization')).toEqual({ users: null });
	});
});

describe('response headers', () => {
	test('by default no header of a subgraph reaches the client', async () => {
		await using router = await routerWith();
		const response = await post(router);
		expect(response.headers.getSetCookie()).toEqual([]);
		expect(response.headers.get('x-tag')).toBeNull();
	});

	test('a named header comes back from every subgraph; set-cookie only when named', async () => {
		await using router = await routerWith({
			propagate: { responseHeaders: ['X-Tag'] },
		});
		const response = await post(router);
		expect(response.headers.get('x-tag')?.split(', ').sort()).toEqual([
			'products',
			'reviews',
			'users',
		]);
		expect(response.headers.getSetCookie()).toEqual([]);
	});

	test('set-cookie, once named, comes back one cookie at a time, from the subgraph named', async () => {
		await using router = await routerWith({
			propagate: {
				perSubgraph: { users: { responseHeaders: ['set-cookie'] } },
			},
		});
		const response = await post(router);
		expect(response.headers.getSetCookie()).toEqual([
			'users-a=1; Path=/',
			'users-b=2; Path=/',
		]);
		expect(response.headers.get('x-tag')).toBeNull();
	});
});

describe('response headers of calls that do not answer', () => {
	test('a call answered by respond() gives no header', async () => {
		await using router = await routerWith({
			propagate: { responseHeaders: ['x-tag'] },
			plugins: [
				defineRouterPlugin({
					name: 'stub',
					onSubgraphRequest: ({ subgraph, respond }) => {
						if (subgraph === 'users')
							respond({ data: { me: { name: 'Stub' } } });
					},
				}),
			],
		});
		const response = await post(router);
		expect(response.headers.get('x-tag')?.split(', ')).not.toContain('users');
		expect(response.headers.get('x-tag')?.split(', ').sort()).toEqual([
			'products',
			'reviews',
		]);
	});

	test('a failed attempt that is retried gives none: only the answered attempt contributes', async () => {
		await using router = await routerWith({
			propagate: { responseHeaders: ['x-tag'] },
			plugins: [
				defineRouterPlugin({
					name: 'lossy',
					onSubgraphRequest({ subgraph, attempt, fetch, setFetch }) {
						if (subgraph !== 'users' || attempt > 1) return;
						// The subgraph answers, then the answer is lost.
						setFetch(async (url, init) => {
							await fetch(url, init);
							throw new Error('connection reset');
						});
					},
					onSubgraphError: ({ retry }) => retry(),
				}),
			],
		});
		const response = await post(router);
		const tags = response.headers.get('x-tag')?.split(', ') ?? [];
		expect(tags.filter((tag) => tag === 'users')).toHaveLength(1);
	});

	test('a header the subgraph names in its own connection header is not sent back', async () => {
		const apps = inProcessFixture({
			plugins: {
				users: [
					definePlugin({
						name: 'hop',
						onRequest({ responseHeaders }) {
							responseHeaders.set('x-hop', 'users');
							responseHeaders.set('x-tag', 'users');
							responseHeaders.set('connection', 'x-hop');
						},
					}),
				],
			},
		});
		await using router = createRouter({
			subgraphs: {
				users: apps.users,
				products: apps.products,
				reviews: apps.reviews,
			},
			propagate: { responseHeaders: ['x-hop', 'x-tag'] },
			onUnexpected: false,
		});
		await router.ready;
		const response = await post(router);
		expect(response.headers.get('x-hop')).toBeNull();
		expect(response.headers.get('x-tag')).toContain('users');
		await apps.dispose();
	});
});

describe('the propagate option', () => {
	const refused = (propagate: unknown) => {
		try {
			createRouter({
				subgraphs: { users: fx.users },
				propagate: propagate as never,
			});
		} catch (error) {
			expect(error).toBeInstanceOf(GraxiaConfigError);
			return (error as Error).message;
		}
		throw new Error('createRouter accepted the option');
	};

	test.each([
		[
			{ headers: ['Connection'] },
			'propagate.headers cannot forward "connection": it is a hop-by-hop header, which belongs to one connection.',
		],
		[
			{ headers: ['x-request-id'] },
			'propagate.headers cannot forward "x-request-id": the router sends its own request id to the subgraphs.',
		],
		[
			{ perSubgraph: { users: { headers: ['x-graxia-subgraph-token'] } } },
			'propagate.perSubgraph.users.headers cannot forward "x-graxia-subgraph-token": the router signs its calls itself (the keys option).',
		],
		[
			{ headers: ['content-type'] },
			'propagate.headers cannot forward "content-type": the router sets it itself on each call.',
		],
		[
			{ headers: ['content-encoding'] },
			'propagate.headers cannot forward "content-encoding": the router sets it itself on each call.',
		],
		[
			{ headers: ['Expect'] },
			'propagate.headers cannot forward "expect": it is a hop-by-hop header, which belongs to one connection.',
		],
		[
			{ responseHeaders: ['transfer-encoding'] },
			'propagate.responseHeaders cannot send back "transfer-encoding": it is a hop-by-hop header, which belongs to one connection.',
		],
		[
			{ responseHeaders: ['content-length'] },
			'propagate.responseHeaders cannot send back "content-length": the router sets it itself on its response.',
		],
		[
			{ perSubgraph: { users: { responseHeaders: ['x-request-id'] } } },
			'propagate.perSubgraph.users.responseHeaders cannot send back "x-request-id": the router answers with its own request id.',
		],
		[
			{ headers: 'authorization' },
			"propagate.headers must be an array of header names, such as ['authorization'].",
		],
		[
			{ headers: ['bad name'] },
			'propagate.headers holds "bad name", which is not a header name.',
		],
		[
			['authorization'],
			'The propagate option of createRouter must be { headers?, responseHeaders?, perSubgraph? }, each list an array of header names.',
		],
		[
			{ perSubgraph: { billing: { headers: ['cookie'] } } },
			'propagate.perSubgraph names "billing", which the supergraph does not have. Its subgraphs are: users.',
		],
	])('refuses %j', async (propagate, message) => {
		if (!message.includes('billing')) {
			expect(refused(propagate)).toBe(message);
			return;
		}
		// Known once the subgraphs are composed: `ready` rejects with it.
		const router = createRouter({
			subgraphs: { users: fx.users },
			propagate: propagate as never,
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow(message);
		await router.dispose();
	});
});
