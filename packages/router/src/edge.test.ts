import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { definePlugin } from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { createRouter } from './create-router';
import { type Fixture, startFixture } from './fixtures.test-util';
import type { RouterOptions } from './options';

let fx: Fixture;

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
afterAll(() => fx.stop());

/** A router with the given edge options, its test client, and a cleanup. */
function edge(options: Omit<RouterOptions, 'supergraph'>) {
	const router = createRouter({
		supergraph: fx.supergraphSdl,
		onUnexpected: false,
		...options,
	});
	return {
		router,
		client: createTestClient(router),
		[Symbol.asyncDispose]: () => router.dispose(),
	};
}

const limits = (errors: readonly { extensions?: unknown }[] | undefined) =>
	errors?.map(
		(error) => (error.extensions as { limit?: { name: string } })?.limit?.name,
	);

const codes = (errors: readonly { extensions?: unknown }[] | undefined) =>
	errors?.map((error) => (error.extensions as { code?: string })?.code);

describe('core checks the operation at the router, before any subgraph is called', () => {
	test('depth limit', async () => {
		await using at = edge({ limits: { depth: 2 } });
		const deep = await at.client.query(
			'{ me { reviews { product { name } } } }',
		);
		expect(deep.data).toBeUndefined();
		expect(limits(deep.errors)).toEqual(['depth']);
		expect(fx.calls).toEqual([]);
		const shallow = await at.client.query('{ me { name } }');
		expect(shallow.data).toEqual({ me: { name: 'Ada' } });
	});

	test('alias and root field limits', async () => {
		await using at = edge({ limits: { aliases: 1, rootFields: 1 } });
		const aliases = await at.client.query('{ me { a: name b: name } }');
		expect(limits(aliases.errors)).toEqual(['aliases']);
		const roots = await at.client.query(
			'{ me { name } latestReview { body } }',
		);
		expect(limits(roots.errors)).toEqual(['rootFields']);
		expect(fx.calls).toEqual([]);
	});

	test('cost limit, lists of the supergraph counted', async () => {
		await using at = edge({
			limits: { cost: { max: 20, defaultListSize: 10 } },
		});
		const costly = await at.client.query(
			'{ products { reviews { author { name } } } }',
		);
		expect(costly.data).toBeUndefined();
		expect(limits(costly.errors)).toEqual(['cost']);
		expect(fx.calls).toEqual([]);
		const cheap = await at.client.query('{ me { name } }');
		expect(cheap.errors).toBeUndefined();
	});

	test('body size limit', async () => {
		await using at = edge({ limits: { bodyBytes: 64 } });
		const big = await at.client.query(`{ me { name } } ${'#'.repeat(100)}`);
		expect(big.status).toBe(413);
		expect(codes(big.errors)).toEqual(['BODY_TOO_LARGE']);
		expect(at.router.limits.bodyBytes).toBe(64);
	});

	test('CSRF: a GET without the header is refused, with it it is answered', async () => {
		await using at = edge({});
		const url = `http://router.local/graphql?query=${encodeURIComponent('{ me { name } }')}`;
		const bare = await at.router.fetch(new Request(url));
		expect(bare.status).toBe(403);
		expect(codes((await bare.json()).errors)).toEqual(['CSRF_HEADER_REQUIRED']);
		expect(fx.calls).toEqual([]);
		// The test client reads the header name from the router, as it does from a graxia instance.
		const allowed = await at.client.query('{ me { name } }', { method: 'GET' });
		expect(allowed.data).toEqual({ me: { name: 'Ada' } });
	});

	test('trusted documents: strict mode runs the manifest only', async () => {
		await using at = edge({
			trustedDocuments: {
				mode: 'strict',
				manifest: { 'me-1': '{ me { name } }' },
			},
		});
		expect(at.router.trustedDocuments).toEqual({ mode: 'strict' });
		const trusted = await at.client.query(null, { documentId: 'me-1' });
		expect(trusted.data).toEqual({ me: { name: 'Ada' } });
		fx.reset();
		const free = await at.client.query('{ products { id } }');
		expect(codes(free.errors)).toEqual(['PERSISTED_QUERY_ONLY']);
		expect(fx.calls).toEqual([]);
	});

	test('introspection off', async () => {
		await using at = edge({ introspection: false });
		const result = await at.client.query('{ __schema { types { name } } }');
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.message).toContain(
			'introspection is not allowed',
		);
		expect(fx.calls).toEqual([]);
		const typename = await at.client.query('{ me { __typename } }');
		expect(typename.data).toEqual({ me: { __typename: 'User' } });
	});

	test('introspection on shows the public schema only', async () => {
		await using at = edge({ introspection: true });
		const result = await at.client.query<{
			__schema: { types: { name: string }[] };
		}>('{ __schema { types { name } } }');
		const names = result.data?.__schema.types.map((type) => type.name) ?? [];
		expect(names).toContain('Review');
		expect(
			names.filter((name) =>
				/^(join__|link__|_Any|_Entity|_Service)/.test(name),
			),
		).toEqual([]);
	});

	test('an unknown field is a validation error of the router', async () => {
		await using at = edge({});
		const result = await at.client.query('{ me { nope } }');
		expect(codes(result.errors)).toEqual(['GRAPHQL_VALIDATION_FAILED']);
		expect(fx.calls).toEqual([]);
	});

	test('a plugin runs once per client operation, not per subgraph call', async () => {
		let executions = 0;
		const spy = definePlugin({
			name: 'spy',
			onExecute() {
				executions += 1;
			},
		});
		await using at = edge({ plugins: [spy] });
		const result = await at.client.query(
			'query Mine { me { reviews { product { name } } } }',
		);
		expect(result.errors).toBeUndefined();
		expect(fx.calls.length).toBeGreaterThan(1);
		expect(executions).toBe(1);
	});
});
