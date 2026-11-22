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
import {
	closedUrl,
	type Fixture,
	serveRaw,
	startFixture,
} from './fixtures.test-util';

let fx: Fixture;
const { routerWith, inProduction, brokenUsers, stop } = errorHarness(() => fx);

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
const extra: (() => unknown)[] = [];
afterAll(async () => {
	for (const end of extra) await end();
	await stop();
	await fx.stop();
});

const ME = '{ me { name } }';

describe('in production', () => {
	test.each([
		[
			'SUBGRAPH_UNAVAILABLE',
			async () => ({ subgraphs: { users: { url: await closedUrl() } } }),
		],
		[
			'SUBGRAPH_TIMEOUT',
			async () => ({ subgraphs: { users: { timeoutMs: 40 } } }),
		],
		[
			'SUBGRAPH_BAD_RESPONSE',
			async () => brokenUsers(() => new Response('nope')),
		],
	] as const)(
		'%s is masked like any unexpected error, and reported',
		async (code, options) => {
			fx.knobs.slowMs = 300;
			await using at = inProduction(await options());
			const document = code === 'SUBGRAPH_TIMEOUT' ? '{ slow }' : ME;
			const result = await at.router.execute({ document });
			expect(result.errors).toHaveLength(1);
			const [error] = result.errors ?? [];
			expect(error?.message).toBe('Unexpected error.');
			expect(Object.keys(error?.extensions ?? {}).sort()).toEqual([
				'code',
				'correlationId',
				'fix',
			]);
			expect(error?.extensions?.['code']).toBe('INTERNAL_SERVER_ERROR');
			expect(JSON.stringify(result)).not.toContain('users');
			expect(at.unexpected).toHaveLength(1);
			const reported = at.unexpected[0] as SubgraphError;
			expect(reported).toBeInstanceOf(SubgraphError);
			expect(reported.code).toBe(code);
			expect(reported.subgraph).toBe('users');
		},
	);
});

describe('in production, one failed call behind several fields', () => {
	test('is masked at each field and reported once', async () => {
		await using at = inProduction(brokenUsers(() => new Response('nope')));
		const result = await at.router.execute({
			document: '{ products { reviews { author { name } } } }',
		});
		// One `_entities` call for every author, which failed: an error per field, one failure.
		expect(result.errors?.length).toBeGreaterThan(1);
		for (const error of result.errors ?? [])
			expect(error.message).toBe('Unexpected error.');
		expect(at.unexpected).toHaveLength(1);
		const [reported] = at.unexpected as SubgraphError[];
		expect(reported).toBeInstanceOf(SubgraphError);
		expect(reported?.code).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('two requests that fail are two reports', async () => {
		await using at = inProduction(brokenUsers(() => new Response('nope')));
		await at.router.execute({ document: ME });
		await at.router.execute({ document: ME });
		expect(at.unexpected).toHaveLength(2);
	});
});

describe('the client leaves', () => {
	test('the subgraph call is aborted and no subgraph failure is named', async () => {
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
		await using at = routerWith({
			subgraphs: { users: { url: raw.url } },
		});
		const controller = new AbortController();
		const pending = at.router.execute({
			document: ME,
			signal: controller.signal,
		});
		await received;
		controller.abort();
		const result = await pending;
		expect(result.errors?.[0]?.extensions?.['code']).toBe('OPERATION_ABORTED');
		await Bun.sleep(50);
		expect(aborted).toBe(true);
		expect(JSON.stringify(result)).not.toContain('SUBGRAPH_');
		expect(at.unexpected).toEqual([]);
	});
});
