import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { definePlugin } from '@softistx/graxia';
import { type ExecutionResult, GraphQLError } from 'graphql';
import { nullOnCritical, nullOutputOnCritical } from './critical';
import { PlanFailedError } from './errors';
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

/** `me` comes from the users subgraph, `products` from another one that answers. */
const BOTH = '{ me { name } products { name } }';

const critical = {
	message: 'No subgraph can resolve me.',
	path: ['me'],
	extensions: { CRITICAL_ERROR: true },
};

/** A users subgraph whose every answer is `errors` over `data` (a null `me` by default). */
function usersAnswering(error: object, data: object = { me: null }) {
	return brokenUsers(() => Response.json({ data, errors: [error] }));
}

/** A plugin whose execute function answers `result`, as the planner's error would end up in it. */
function answering(result: ExecutionResult, enforce?: 'post') {
	return definePlugin({
		name: 'answering',
		enforce,
		onExecute({ setExecuteFn }) {
			setExecuteFn(() => result);
		},
	});
}

describe('nullOnCritical', () => {
	const data = { me: null, products: [] };

	test('nulls data and keeps every error when one is marked', () => {
		const plain = new GraphQLError('Sign in.');
		const marked = new GraphQLError('No plan.', {
			extensions: { CRITICAL_ERROR: true },
		});
		expect(nullOnCritical({ data, errors: [plain, marked] })).toEqual({
			data: null,
			errors: [plain, marked],
		});
	});

	test('keeps the other keys of the result', () => {
		const errors = [
			new GraphQLError('No plan.', { extensions: { CRITICAL_ERROR: true } }),
		];
		expect(nullOnCritical({ data, errors, extensions: { cost: 3 } })).toEqual({
			data: null,
			errors,
			extensions: { cost: 3 },
		});
	});

	test.each([
		['no error', undefined],
		['an error without the mark', [new GraphQLError('Sign in.')]],
		[
			'a mark that is not `true`',
			[new GraphQLError('No.', { extensions: { CRITICAL_ERROR: 'true' } })],
		],
	])('returns the result as is with %s', (_name, errors) => {
		const result: ExecutionResult = errors ? { data, errors } : { data };
		expect(nullOnCritical(result)).toBe(result);
	});

	test('returns a result whose data is already null as is', () => {
		const result: ExecutionResult = {
			data: null,
			errors: [
				new GraphQLError('No.', { extensions: { CRITICAL_ERROR: true } }),
			],
		};
		expect(nullOnCritical(result)).toBe(result);
	});
});

describe('an error marked CRITICAL_ERROR', () => {
	test('nulls the whole response, the fields that resolved included', async () => {
		await using at = routerWith(usersAnswering(critical));
		const result = await at.router.execute({ document: BOTH });
		expect(result.data).toBeNull();
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe(critical.message);
		expect(result.errors?.[0]?.path).toEqual(['me']);
		expect(result.errors?.[0]?.extensions?.['CRITICAL_ERROR']).toBe(true);
	});

	test('over HTTP too: the body carries `data: null` and the errors', async () => {
		await using at = routerWith(usersAnswering(critical));
		const response = await at.router.fetch(
			new Request('http://router.test/graphql', {
				method: 'POST',
				headers: {
					accept: 'application/json',
					'content-type': 'application/json',
				},
				body: JSON.stringify({ query: BOTH }),
			}),
		);
		const body = (await response.json()) as ExecutionResult;
		expect(body.data).toBeNull();
		expect(body.errors).toHaveLength(1);
	});

	test('an unmarked error nulls its field only', async () => {
		const { extensions: _mark, ...plain } = critical;
		await using at = routerWith(usersAnswering(plain));
		const result = await at.router.execute({ document: BOTH });
		expect(result.data?.['me']).toBeNull();
		expect(result.data?.['products']).not.toHaveLength(0);
		expect(result.errors).toHaveLength(1);
	});

	test('a mutation is nulled the same way', async () => {
		await using at = routerWith(
			usersAnswering({ ...critical, path: ['rename'] }, { rename: null }),
		);
		const result = await at.router.execute({
			document:
				'mutation { rename(id: "u1", name: "Ada") { name } setPrice(id: "p1", price: 2) { price } }',
		});
		expect(result.data).toBeNull();
		expect(result.errors?.[0]?.path).toEqual(['rename']);
	});

	test("a host plugin's after-hook that decorates the result reads `data: null`, and so does the client", async () => {
		const seen: unknown[] = [];
		const decorating = definePlugin({
			name: 'decorating',
			onExecute:
				() =>
				({ result, setResult }) => {
					const single = result as ExecutionResult;
					seen.push(single.data);
					setResult({ ...single, extensions: { decorated: true } });
				},
		});
		await using at = routerWith({
			...usersAnswering(critical),
			plugins: [decorating],
		});
		const result = await at.router.execute({ document: BOTH });
		expect(seen).toEqual([null]);
		expect(result.data).toBeNull();
		expect(result.errors).toHaveLength(1);
		expect(result.extensions).toEqual({ decorated: true });
	});

	test("the rule wraps the execute function of a host's `enforce: 'post'` plugin", async () => {
		const marked = new GraphQLError('No plan.', {
			extensions: { CRITICAL_ERROR: true },
		});
		await using at = routerWith({
			plugins: [answering({ data: { me: null }, errors: [marked] }, 'post')],
		});
		const result = await at.router.execute({ document: '{ me { name } }' });
		expect(result.data).toBeNull();
		expect(result.errors).toHaveLength(1);
	});

	test('a host plugin that answers with setResult in its hook skips the rule', async () => {
		const marked = new GraphQLError('No plan.', {
			extensions: { CRITICAL_ERROR: true },
		});
		const own = { data: { me: null }, errors: [marked] };
		const cached = definePlugin({
			name: 'cached',
			onExecute({ setResult }) {
				setResult(own);
			},
		});
		await using at = routerWith({ plugins: [cached] });
		const result = await at.router.execute({ document: '{ me { name } }' });
		expect(result.data).toEqual({ me: null });
	});
});

describe('streams', () => {
	test('an incremental result and an event stream are returned as they are', async () => {
		const marked = new GraphQLError('No plan.', {
			extensions: { CRITICAL_ERROR: true },
		});
		async function* events() {
			yield { data: { me: null }, errors: [marked] };
		}
		const stream = events();
		expect(nullOutputOnCritical(stream)).toBe(stream);
		const incremental = {
			initialResult: { data: { me: null }, errors: [marked], hasNext: true },
			subsequentResults: events(),
		} as unknown as Parameters<typeof nullOutputOnCritical>[0];
		expect(nullOutputOnCritical(incremental)).toBe(incremental);
		await stream.return(undefined);
	});
});

describe("the router's own plugins", () => {
	test("are not listed in a host plugin's `setup({ plugins })`", async () => {
		let names: readonly string[] = [];
		const last = definePlugin({
			name: 'host-last',
			enforce: 'post',
			setup(api) {
				names = api.plugins;
			},
		});
		await using at = routerWith({ plugins: [last] });
		await at.router.ready;
		expect(names).toEqual(['host-last']);
	});

	test('take no name from the host: a plugin named `router:critical-error` is accepted, and the rule still applies', async () => {
		const same = definePlugin({
			name: 'router:critical-error',
			enforce: 'post',
			onExecute({ setExecuteFn }) {
				setExecuteFn(() => ({ data: { me: null }, errors: [marked] }));
			},
		});
		const marked = new GraphQLError('No plan.', {
			extensions: { CRITICAL_ERROR: true },
		});
		await using at = routerWith({ plugins: [same] });
		const result = await at.router.execute({ document: '{ me { name } }' });
		expect(result.data).toBeNull();
	});
});

describe('in production', () => {
	test('the mark of a subgraph error is not forwarded, so only its field is null', async () => {
		await using at = inProduction(
			usersAnswering({
				...critical,
				extensions: { ...critical.extensions, code: 'NO_PLAN' },
			}),
		);
		const result = await at.router.execute({ document: BOTH });
		expect(result.data?.['me']).toBeNull();
		expect(result.data?.['products']).not.toHaveLength(0);
		expect(result.errors?.[0]?.extensions).toEqual({ code: 'NO_PLAN' });
	});

	test("with forwardSubgraphErrors: 'verbatim', a subgraph's mark nulls the response", async () => {
		await using at = inProduction({
			...usersAnswering(critical),
			forwardSubgraphErrors: 'verbatim',
		});
		const result = await at.router.execute({ document: BOTH });
		expect(result.data).toBeNull();
		expect(result.errors).toHaveLength(1);
		// A subgraph's own mark is not the planner's: no router code, no plan-failure report.
		expect(result.errors?.[0]?.extensions?.['code']).not.toBe(
			'SUBGRAPH_PLAN_FAILED',
		);
		expect(at.unexpected.some((e) => e instanceof PlanFailedError)).toBe(false);
	});

	test('a GraphQLError keeps its mark: masking exposes it as is, data is null', async () => {
		const marked = new GraphQLError('No subgraph can resolve me.', {
			path: ['me'],
			extensions: { CRITICAL_ERROR: true },
		});
		await using at = inProduction({
			plugins: [answering({ data: { me: null }, errors: [marked] })],
		});
		const result = await at.router.execute({ document: '{ me { name } }' });
		expect(result.data).toBeNull();
		expect(result.errors?.[0]?.message).toBe(marked.message);
		expect(result.errors?.[0]?.extensions?.['CRITICAL_ERROR']).toBe(true);
		expect(at.unexpected).toEqual([]);
	});

	test('a marked error that is masked still nulls the response, and loses its mark', async () => {
		// A plain Error is what masking replaces; the rule has run before.
		const cause = Object.assign(new Error('planner internals'), {
			extensions: { CRITICAL_ERROR: true },
		});
		const marked = new GraphQLError(cause.message, {
			path: ['me'],
			originalError: cause,
		});
		await using at = inProduction({
			plugins: [answering({ data: { me: null }, errors: [marked] })],
		});
		const result = await at.router.execute({ document: '{ me { name } }' });
		expect(result.data).toBeNull();
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(result.errors?.[0]?.extensions?.['CRITICAL_ERROR']).toBeUndefined();
		expect(at.unexpected).toEqual([cause]);
	});
});
