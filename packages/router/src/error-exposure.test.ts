import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from './create-router';
import { closedUrl, type Fixture, startFixture } from './fixtures.test-util';
import type { RouterOptions } from './options';

/**
 * What a client reads of a failed subgraph call follows core's `maskErrors`,
 * whatever `NODE_ENV` says: the router exposes subgraph errors only where core
 * exposes its own, and an explicit `forwardSubgraphErrors` wins.
 */

let fx: Fixture;
beforeAll(async () => {
	fx = await startFixture();
});
afterAll(() => fx.stop());

type Edge = Omit<RouterOptions, 'supergraph'>;

interface Answer {
	errors: { message: string; extensions: Record<string, unknown> }[];
}

/** One `me` query against a router whose `users` subgraph is down, built under `env` (`undefined` unsets `NODE_ENV`). */
async function failedCall(
	env: string | undefined,
	edge: Edge = {},
): Promise<Answer> {
	const before = process.env['NODE_ENV'];
	if (env === undefined) delete process.env['NODE_ENV'];
	else process.env['NODE_ENV'] = env;
	const router = (() => {
		try {
			return createRouter({
				supergraph: fx.supergraphSdl,
				subgraphs: { users: { url: closedUrl$.url } },
				onUnexpected: false,
				...edge,
			});
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
	})();
	try {
		const result = await router.execute({ document: '{ me { name } }' });
		return result as unknown as Answer;
	} finally {
		await router.dispose();
	}
}

const closedUrl$ = { url: '' };
beforeAll(async () => {
	closedUrl$.url = await closedUrl();
});

describe('the default follows core', () => {
	test.each([undefined, 'development', 'test'])(
		'NODE_ENV=%p: a failed call is masked, as core masks its own errors',
		async (env) => {
			const body = await failedCall(env);
			expect(body.errors[0]?.message).toBe('Unexpected error.');
			expect(body.errors[0]?.extensions['code']).toBe(
				'INTERNAL_SERVER_ERROR',
			);
			expect(body.errors[0]?.extensions['subgraph']).toBeUndefined();
		},
	);

	test.each([undefined, 'production'])(
		'maskErrors: false (NODE_ENV=%p) exposes the failure with its subgraph',
		async (env) => {
			const body = await failedCall(env, { maskErrors: false });
			expect(body.errors[0]?.extensions['code']).toBe('SUBGRAPH_UNAVAILABLE');
			expect(body.errors[0]?.extensions['subgraph']).toBe('users');
		},
	);

	test('maskErrors: true keeps it masked', async () => {
		const body = await failedCall('development', { maskErrors: true });
		expect(body.errors[0]?.message).toBe('Unexpected error.');
	});
});

describe('an explicit forwardSubgraphErrors wins', () => {
	test("'coded' on an unmasked router keeps a failed call's code, without the verbatim extras", async () => {
		const body = await failedCall(undefined, {
			maskErrors: false,
			forwardSubgraphErrors: 'coded',
		});
		expect(body.errors[0]?.extensions['code']).toBe('SUBGRAPH_UNAVAILABLE');
	});

	test("'verbatim' on a masked router still masks a failed call: only core's switch exposes it", async () => {
		const body = await failedCall(undefined, {
			forwardSubgraphErrors: 'verbatim',
		});
		expect(body.errors[0]?.message).toBe('Unexpected error.');
	});
});
