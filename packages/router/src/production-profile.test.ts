import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from './create-router';
import { closedUrl, type Fixture, startFixture } from './fixtures.test-util';
import type { RouterOptions } from './options';

/**
 * The production profile, end to end over HTTP: the same router built twice,
 * once outside production and once with `NODE_ENV=production`, so each default
 * the profile changes is seen next to its development value.
 */

let fx: Fixture;
beforeAll(async () => {
	fx = await startFixture();
});
afterAll(() => fx.stop());

type Edge = Omit<RouterOptions, 'supergraph'>;

/** Builds the router as a process started with `env` would, then restores `NODE_ENV`. */
async function serveAs(env: 'production' | 'development', edge: Edge = {}) {
	const before = process.env['NODE_ENV'];
	process.env['NODE_ENV'] = env;
	const unexpected: unknown[] = [];
	const router = (() => {
		try {
			return createRouter({
				supergraph: fx.supergraphSdl,
				explain: true,
				health: true,
				onUnexpected: (error) => unexpected.push(error),
				...edge,
			});
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
	})();
	const server = router.serve({ port: 0, hostname: '127.0.0.1' });
	const base = `http://127.0.0.1:${server.port}`;
	return {
		unexpected,
		base,
		post: (query: string, headers: Record<string, string> = {}) =>
			fetch(`${base}/graphql`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...headers },
				body: JSON.stringify({ query }),
			}),
		async [Symbol.asyncDispose]() {
			await server.stop(true);
			await router.dispose();
		},
	};
}

/** Options that send every `users` call to a port nothing listens on. */
async function usersDown(): Promise<Edge> {
	return { subgraphs: { users: { url: await closedUrl() } } };
}

describe('NODE_ENV=production', () => {
	test('a failed subgraph call is masked, reported, and carries no development detail', async () => {
		await using prod = await serveAs('production', await usersDown());
		const body = (await (await prod.post('{ me { name } }')).json()) as {
			errors: { message: string; extensions: Record<string, unknown> }[];
		};
		const [error] = body.errors;
		expect(body.errors).toHaveLength(1);
		expect(error?.message).toBe('Unexpected error.');
		expect(Object.keys(error?.extensions ?? {}).sort()).toEqual([
			'code',
			'correlationId',
			'fix',
		]);
		expect(error?.extensions['subgraph']).toBeUndefined();
		expect(JSON.stringify(body)).not.toContain('127.0.0.1');
		expect(prod.unexpected).toHaveLength(1);
	});

	test('the same failure on an unmasked router (maskErrors: false) names the subgraph', async () => {
		await using dev = await serveAs('development', {
			...(await usersDown()),
			maskErrors: false,
		});
		const body = (await (await dev.post('{ me { name } }')).json()) as {
			errors: { extensions: Record<string, unknown> }[];
		};
		expect(body.errors[0]?.extensions['code']).toBe('SUBGRAPH_UNAVAILABLE');
		expect(body.errors[0]?.extensions['subgraph']).toBe('users');
	});

	test('explain is off: x-graxia-explain adds no queryPlan', async () => {
		await using prod = await serveAs('production');
		const response = await prod.post('{ me { name } }', {
			'x-graxia-explain': '1',
		});
		const body = (await response.json()) as {
			data?: unknown;
			extensions?: Record<string, unknown>;
		};
		expect(body.data).toBeDefined();
		expect(body.extensions?.['queryPlan']).toBeUndefined();
		expect(JSON.stringify(body)).not.toContain('queryPlan');
	});

	test('explain answers on an unmasked router, so the check above is not vacuous', async () => {
		await using dev = await serveAs('development', { maskErrors: false });
		const response = await dev.post('{ me { name } }', {
			'x-graxia-explain': '1',
		});
		const body = (await response.json()) as {
			extensions?: Record<string, unknown>;
		};
		expect(body.extensions?.['queryPlan']).toBeDefined();
	});

	test('serve() answers carry no dev hint', async () => {
		await using prod = await serveAs('production');
		const response = await prod.post('{ me { name } }', {
			'x-graxia-explain': '1',
		});
		const text = await response.text();
		expect(text).not.toContain('graxia.dev');
		expect(JSON.stringify([...response.headers])).not.toContain('graxia.dev');
	});

	test('introspection and suggestions are off, so a typo teaches nothing', async () => {
		await using prod = await serveAs('production');
		const typo = (await (await prod.post('{ mee { name } }')).json()) as {
			errors: { message: string }[];
		};
		expect(typo.errors[0]?.message).not.toContain('Did you mean');
		const schema = (await (
			await prod.post('{ __schema { queryType { name } } }')
		).json()) as { errors?: unknown[] };
		expect(schema.errors).toBeDefined();
	});

	test('/healthz and /readyz answer ready, uncached, in production', async () => {
		await using prod = await serveAs('production');
		const live = await fetch(`${prod.base}/healthz`);
		expect(live.status).toBe(200);
		expect(await live.json()).toEqual({ status: 'ok' });
		const ready = await fetch(`${prod.base}/readyz`);
		expect(ready.status).toBe(200);
		expect(ready.headers.get('cache-control')).toBe('no-store');
		expect(await ready.json()).toEqual({ status: 'ready' });
	});
});
