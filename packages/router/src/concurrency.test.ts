import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { errorHarness } from './errors.test-util';
import { type Fixture, serveRaw, startFixture } from './fixtures.test-util';

let fx: Fixture;
const { routerWith } = errorHarness(() => fx);

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
const extra: (() => unknown)[] = [];
afterAll(async () => {
	for (const end of extra) await end();
	await fx.stop();
});

const usersCalls = () => fx.calls.filter((call) => call.subgraph === 'users');

describe('mutations to one subgraph', () => {
	test('two root fields are two calls, the second after the first has ended', async () => {
		fx.knobs.renameDelayMs = 30;
		await using at = routerWith();
		const result = await at.router.execute({
			document:
				'mutation { a: rename(id: "u1", name: "A") { name } b: rename(id: "u1", name: "B") { name } }',
		});
		expect(result.errors).toBeUndefined();
		expect(result.data).toEqual({ a: { name: 'A' }, b: { name: 'B' } });
		expect(fx.log).toEqual([
			'rename:start',
			'rename:end',
			'rename:start',
			'rename:end',
		]);
		expect(usersCalls()).toHaveLength(2);
	});
});

describe('operations that run at the same time', () => {
	test('each keeps its own subgraph calls and its own answer', async () => {
		await using at = routerWith();
		const document =
			'query ($first: Boolean!) { latestReview { author { id name @include(if: $first) } } }';
		const [first, second] = await Promise.all([
			at.router.execute({ document, variables: { first: true } }),
			at.router.execute({ document, variables: { first: false } }),
		]);
		expect(first.data).toEqual({
			latestReview: { author: { id: 'u1', name: 'Ada' } },
		});
		expect(second.data).toEqual({ latestReview: { author: { id: 'u1' } } });
		// One `_entities` call for the operation that reads the name; the other needs none.
		const entities = usersCalls().filter((call) =>
			call.query.includes('_entities'),
		);
		expect(entities).toHaveLength(1);
		expect(fx.calls.filter((call) => call.subgraph === 'reviews')).toHaveLength(
			2,
		);
	});

	test('the same entity asked by two operations is fetched once for each', async () => {
		await using at = routerWith();
		const document = '{ latestReview { author { name } } }';
		const results = await Promise.all([
			at.router.execute({ document }),
			at.router.execute({ document }),
		]);
		for (const result of results)
			expect(result.data).toEqual({
				latestReview: { author: { name: 'Ada' } },
			});
		const entities = usersCalls().filter((call) =>
			call.query.includes('_entities'),
		);
		expect(entities).toHaveLength(2);
	});
});

describe('the client leaves during an entity fetch', () => {
	test('the batched _entities call is aborted and no subgraph failure is named', async () => {
		let aborted = false;
		const { promise: received, resolve } = Promise.withResolvers<void>();
		const raw = serveRaw((request) => {
			request.signal.addEventListener('abort', () => {
				aborted = true;
			});
			resolve();
			return new Promise<Response>(() => {});
		});
		extra.push(raw.stop);
		await using at = routerWith({ subgraphs: { users: { url: raw.url } } });
		const controller = new AbortController();
		const pending = at.router.execute({
			document: '{ products { reviews { author { name } } } }',
			signal: controller.signal,
		});
		await received;
		expect(
			fx.calls.filter((call) => call.subgraph === 'reviews').length,
		).toBeGreaterThan(0);
		controller.abort();
		const result = await pending;
		expect(result.errors?.[0]?.extensions?.['code']).toBe('OPERATION_ABORTED');
		await Bun.sleep(50);
		expect(aborted).toBe(true);
		expect(JSON.stringify(result)).not.toContain('SUBGRAPH_');
		expect(at.unexpected).toEqual([]);
	});
});
