import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { SubgraphError } from './errors';
import { errorHarness } from './errors.test-util';
import { type Fixture, startFixture } from './fixtures.test-util';

let fx: Fixture;
const { routerWith, inProduction, brokenUsers, stop } = errorHarness(() => fx);

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await stop();
	await fx.stop();
});

const ME = '{ me { name } }';
const DB_URL = 'mongodb://admin:hunter2@db.internal:27017/users';

/** What a subgraph that masks nothing answers: its driver's message, a stack and the exception. */
const leak = {
	message: `connect ECONNREFUSED ${DB_URL}`,
	path: ['me'],
	extensions: {
		stacktrace: ['at connect (/srv/users/db.ts:12:3)'],
		exception: { host: 'db.internal', password: 'hunter2' },
	},
};

/** A users subgraph whose every answer is `errors` over a null `me`. */
function usersAnswering(...errors: object[]) {
	return brokenUsers(() => Response.json({ data: { me: null }, errors }));
}

function expectNoLeak(result: unknown) {
	const body = JSON.stringify(result);
	for (const secret of ['mongodb', 'hunter2', 'db.internal', 'stacktrace'])
		expect(body).not.toContain(secret);
}

describe('in production, a subgraph that did not mask', () => {
	test('its uncoded error is masked and reported, with nothing of it in the response', async () => {
		await using at = inProduction(usersAnswering(leak));
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: null });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(result.errors?.[0]?.path).toEqual(['me']);
		expect(result.errors?.[0]?.extensions?.['code']).toBe(
			'INTERNAL_SERVER_ERROR',
		);
		expectNoLeak(result);
		expect(at.unexpected).toHaveLength(1);
		const [reported] = at.unexpected as SubgraphError[];
		expect(reported).toBeInstanceOf(SubgraphError);
		expect(reported?.code).toBe('INTERNAL_SERVER_ERROR');
		expect(reported?.subgraph).toBe('users');
		expect(reported?.message).toContain(DB_URL);
		expect(reported?.cause).toEqual(leak);
	});

	test('an INTERNAL_SERVER_ERROR it coded itself is masked and reported too', async () => {
		const internal = {
			...leak,
			extensions: { ...leak.extensions, code: 'INTERNAL_SERVER_ERROR' },
		};
		await using at = inProduction(usersAnswering(internal));
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expectNoLeak(result);
		expect(at.unexpected).toHaveLength(1);
	});

	test('a coded error keeps its message, path, code and fix, and nothing else', async () => {
		const coded = {
			message: 'Sign in.',
			path: ['me'],
			locations: [{ line: 1, column: 3 }],
			extensions: {
				...leak.extensions,
				code: 'UNAUTHENTICATED',
				fix: 'Send a session cookie.',
				subgraph: 'billing',
				fixes: { internal: true },
			},
		};
		await using at = inProduction(usersAnswering(coded));
		const result = await at.router.execute({ document: ME });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('Sign in.');
		expect(result.errors?.[0]?.path).toEqual(['me']);
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'UNAUTHENTICATED',
			fix: 'Send a session cookie.',
		});
		expectNoLeak(result);
		expect(at.unexpected).toEqual([]);
	});

	test('a fix that is not a string is dropped', async () => {
		await using at = inProduction(
			usersAnswering({
				message: 'No.',
				path: ['me'],
				extensions: { code: 'FORBIDDEN', fix: { secret: DB_URL } },
			}),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.extensions).toEqual({ code: 'FORBIDDEN' });
	});

	test('several errors over one null answer are masked as well', async () => {
		await using at = inProduction(
			brokenUsers(() =>
				Response.json({ data: null, errors: [leak, { message: DB_URL }] }),
			),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: null });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expectNoLeak(result);
		// The field throws the first; the report carries every one of them.
		const reported = at.unexpected as SubgraphError[];
		expect(reported).toHaveLength(2);
		expect(reported.every((error) => error instanceof SubgraphError)).toBe(
			true,
		);
		expect(reported.map((error) => error.cause)).toEqual([
			leak,
			{ message: DB_URL },
		]);
	});

	test('a reporter that throws on the first still receives the ones joined with it', async () => {
		const seen: unknown[] = [];
		await using at = inProduction({
			...brokenUsers(() =>
				Response.json({ data: null, errors: [leak, { message: DB_URL }] }),
			),
			onUnexpected: (error) => {
				seen.push((error as SubgraphError).cause);
				if (seen.length === 1) throw new Error('the log is down');
			},
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(seen).toEqual([leak, { message: DB_URL }]);
	});

	test('a coded error joined with hidden ones is not reported, the hidden ones are', async () => {
		const coded = {
			message: 'Sign in.',
			extensions: { code: 'UNAUTHENTICATED' },
		};
		await using at = inProduction(
			brokenUsers(() =>
				Response.json({
					data: null,
					errors: [leak, coded, { message: DB_URL }],
				}),
			),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect((at.unexpected as SubgraphError[]).map((e) => e.cause)).toEqual([
			leak,
			{ message: DB_URL },
		]);
	});

	test('hidden errors behind a coded first error are reported too', async () => {
		const coded = {
			message: 'Sign in.',
			extensions: { code: 'UNAUTHENTICATED' },
		};
		await using at = inProduction(
			brokenUsers(() =>
				Response.json({
					data: null,
					errors: [coded, leak, { message: DB_URL }],
				}),
			),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('Sign in.');
		expectNoLeak(result);
		const reported = at.unexpected as SubgraphError[];
		expect(reported.map((e) => e.cause)).toEqual([leak, { message: DB_URL }]);
		expect(reported.every((e) => e instanceof SubgraphError)).toBe(true);
		expect(at.infos.every((info) => info.phase === 'execution')).toBe(true);
		expect(at.infos.every((info) => typeof info.requestId === 'string')).toBe(
			true,
		);
		expect(at.infos.every((i) => i.correlationId === i.requestId)).toBe(true);
	});

	test('an error that matches no field is reported, not shown', async () => {
		const stray = { message: `lost ${DB_URL}`, path: ['nowhere'] };
		await using at = inProduction(
			brokenUsers(() =>
				Response.json({ data: { me: { name: 'Ada' } }, errors: [stray] }),
			),
		);
		const result = await at.router.execute({ document: ME });
		expectNoLeak(result);
		const reported = at.unexpected as SubgraphError[];
		expect(reported.map((e) => e.cause)).toEqual([stray]);
		expect(typeof at.infos[0]?.requestId).toBe('string');
	});

	test('an error on an entity fetched for another subgraph is masked at its field', async () => {
		const entity = {
			message: `query failed on ${DB_URL}`,
			path: ['_entities', 0, 'name'],
			extensions: leak.extensions,
		};
		await using at = inProduction(
			brokenUsers(() =>
				Response.json({ data: { _entities: [null] }, errors: [entity] }),
			),
		);
		const result = await at.router.execute({
			document: '{ latestReview { body author { name } } }',
		});
		expect(result.data).toEqual({
			latestReview: { body: 'review r1', author: { name: null } },
		});
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expectNoLeak(result);
		expect(at.unexpected[0]).toBeInstanceOf(SubgraphError);
	});

	test('an error that stands for an item of a list is masked too', async () => {
		const raw = brokenUsers(() =>
			Response.json({
				data: { products: [null, { id: 'p2', name: 'two' }] },
				errors: [{ message: DB_URL, path: ['products', 0] }],
			}),
		);
		await using at = inProduction({
			subgraphs: { products: { url: raw.subgraphs?.['users']?.url ?? '' } },
		});
		const result = await at.router.execute({
			document: '{ products { name } }',
		});
		expect(result.data).toBeNull();
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expectNoLeak(result);
		expect(at.unexpected[0]).toBeInstanceOf(SubgraphError);
	});

	test('the crash a graxia subgraph masked is reported at the router as well', async () => {
		await using at = inProduction();
		const result = await at.router.execute({ document: '{ crash }' });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(JSON.stringify(result)).not.toContain('database');
		expect(at.unexpected).toHaveLength(1);
		expect((at.unexpected[0] as SubgraphError).subgraph).toBe('users');
	});
});

describe('forwardSubgraphErrors', () => {
	test("'verbatim' in production forwards what the subgraph returned, as is", async () => {
		await using at = inProduction({
			...usersAnswering(leak),
			forwardSubgraphErrors: 'verbatim',
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe(leak.message);
		expect(result.errors?.[0]?.extensions).toEqual(leak.extensions);
		expect(at.unexpected).toEqual([]);
	});

	test("'coded' on a masked router masks as production does", async () => {
		await using at = routerWith({
			...usersAnswering(leak),
			maskErrors: true,
			forwardSubgraphErrors: 'coded',
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(result.errors?.[0]?.extensions?.['subgraph']).toBeUndefined();
		expect(at.unexpected).toHaveLength(1);
	});

	test('on an unmasked router (maskErrors: false) the default forwards as is, with the subgraph name', async () => {
		await using at = routerWith({
			...usersAnswering(leak),
			maskErrors: false,
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe(leak.message);
		expect(result.errors?.[0]?.extensions).toEqual({
			...leak.extensions,
			subgraph: 'users',
		});
	});
});
