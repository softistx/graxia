import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import { USERS } from '../subgraphs.test-util';
import { FEED, KEY, startFeed, startUsers } from '../subscriptions.test-util';
import { subscribeSse } from '../subscriptions-client.test-util';
import { until } from '../supergraph/versions.test-util';

/**
 * The router and its subgraphs over real sockets (no in-process transport):
 * the feed takes v2 tokens only and wants `authorization` and `x-tenant`
 * signed.
 */
const feed = startFeed(true, true, undefined, {
	signedHeaders: ['authorization', 'x-tenant'],
	minTokenVersion: 2,
});
const users = startUsers();
let sdl = '';
beforeAll(async () => {
	const composed = await composeSupergraph([
		{ name: 'feed', url: feed.url, typeDefs: FEED },
		{ name: 'users', url: users.url, typeDefs: USERS },
	]);
	if (!composed.ok) throw new Error(composed.errors[0]?.message);
	sdl = composed.supergraphSdl;
});
afterAll(async () => {
	await Promise.all([feed.stop(), users.stop()]);
});
beforeEach(() => feed.reset());

const CLIENT = { authorization: 'Bearer a', 'x-tenant': 't1' };
const JOINED = 'subscription { userJoined { id } }';

/** The bodies the router sent to the feed over HTTP, for a replay (the headers are read where the feed got them). */
const bodies: string[] = [];
const spy = defineRouterPlugin({
	name: 'spy',
	onSubgraphRequest({ subgraph, body }) {
		if (subgraph === 'feed') bodies.push(body);
	},
});

const routerOver = (subscriptions: 'sse' | 'ws') =>
	createRouter({
		supergraph: sdl,
		subgraphs: {
			feed: { url: feed.url, subscriptions },
			users: { url: users.url },
		},
		keys: KEY,
		propagate: { headers: ['authorization', 'x-tenant'] },
		plugins: [spy],
		onUnexpected: false,
	});

describe('v2 tokens over the network', () => {
	test('a query is accepted, and a captured call replayed with a forged x-tenant is refused', async () => {
		await using router = routerOver('sse');
		bodies.length = 0;
		const answer = await router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...CLIENT },
				body: JSON.stringify({ query: '{ feedPing }' }),
			}),
		);
		expect(await answer.json()).toEqual({ data: { feedPing: 'pong' } });
		const call = {
			headers: feed.headers.at(-1) ?? new Headers(),
			body: bodies.at(-1),
		};
		expect(call.headers.get('x-graxia-subgraph-token')).toStartWith('v2.');
		const replay = (tenant: string) =>
			fetch(feed.url, {
				method: 'POST',
				headers: {
					...Object.fromEntries(call.headers ?? []),
					'x-tenant': tenant,
				},
				body: call.body ?? '',
			});
		expect((await replay('t1')).status).toBe(200);
		expect((await replay('t2')).status).toBe(401);
	});

	test('a server-sent events subscription streams under signedHeaders', async () => {
		await using router = routerOver('sse');
		const seen = await subscribeSse(router, JOINED, CLIENT);
		await until(() => feed.open() === 1);
		feed.push('u1');
		await seen.events(1);
		expect(seen.results[0]?.data?.userJoined?.id).toBe('u1');
		await seen.leave();
	});

	test('a ws subscription streams: the token covers the upgrade headers', async () => {
		await using router = routerOver('ws');
		const seen = await subscribeSse(router, JOINED, CLIENT);
		await until(() => feed.open() === 1);
		feed.push('u1');
		await seen.events(1);
		expect(seen.results[0]?.data?.userJoined?.id).toBe('u1');
		expect(feed.headers.at(-1)?.get('x-tenant')).toBe('t1');
		await seen.leave();
	});
});
