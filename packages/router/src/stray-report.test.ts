import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import type { RequestState } from '@softistx/graxia';
import { incrementalRequest, readPayloads } from './defer.test-util';
import { SubgraphError } from './errors';
import { errorHarness } from './errors.test-util';
import { type Fixture, startFixture } from './fixtures.test-util';
import { closeLog, logHidden, openLog } from './hidden-log';

let fx: Fixture;
const { inProduction, brokenUsers, stop } = errorHarness(() => fx);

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
const leak = { message: `connect ECONNREFUSED ${DB_URL}`, path: ['me'] };
const coded = { message: 'Sign in.', extensions: { code: 'UNAUTHENTICATED' } };

/** A users subgraph whose every answer is `errors` over a null `me`. */
const answering = (...errors: object[]) =>
	brokenUsers(() => Response.json({ data: null, errors }));

describe('the hidden errors no field carried', () => {
	test('under @defer each is reported once', async () => {
		await using at = inProduction(answering(coded, leak, { message: DB_URL }));
		const response = await at.router.fetch(
			incrementalRequest('{ me { id ... @defer { name } } }', 'sse'),
		);
		await readPayloads(response, 'sse');
		expect((at.unexpected as SubgraphError[]).map((e) => e.cause)).toEqual([
			leak,
			{ message: DB_URL },
		]);
	});

	test('a throwing reporter does not keep the others from being reported', async () => {
		const seen: unknown[] = [];
		await using at = inProduction({
			...answering(coded, leak, { message: DB_URL }),
			onUnexpected: (error) => {
				seen.push((error as SubgraphError).cause);
				if (seen.length === 1) throw new Error('the log is down');
			},
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Sign in.');
		expect(seen).toEqual([leak, { message: DB_URL }]);
	});

	test('onUnexpected: false reports nothing and the response is the same', async () => {
		await using at = inProduction({
			...answering(coded, leak),
			onUnexpected: false,
		});
		const result = await at.router.execute({ document: ME });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('Sign in.');
		expect(at.unexpected).toEqual([]);
	});
});

describe('the log of an operation', () => {
	const fresh = (): RequestState => {
		const bag = new Map<symbol, unknown>();
		return {
			set: (key: { id: symbol }, value: unknown) => void bag.set(key.id, value),
			get: (key: { id: symbol }) => bag.get(key.id),
		} as unknown as RequestState;
	};
	const failure = () =>
		new SubgraphError('INTERNAL_SERVER_ERROR', 'users', 'hidden');

	test('keeps nothing when it was never opened (a subscription event, a late chunk)', () => {
		const state = fresh();
		for (let i = 0; i < 100; i++) logHidden(state, failure());
		openLog(state);
		expect(closeLog(state)).toEqual([]);
	});

	test('is dropped once closed: later errors are not kept', () => {
		const state = fresh();
		openLog(state);
		const first = failure();
		logHidden(state, first);
		expect(closeLog(state)).toEqual([first]);
		logHidden(state, failure());
		expect(closeLog(state)).toEqual([]);
	});
});
