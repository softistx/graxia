import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import {
	isHeaderName,
	type SubgraphKey,
	signSubgraphToken,
	verifySubgraphToken,
} from './index';

const key: SubgraphKey = {
	kid: '2026-11',
	secret: 'graxia-test-secret-0123456789abcdef',
};
const body = '{"query":"{ me { name } }"}';
const T0 = 1_800_000_000;
const now = () => T0 * 1000;
const NAME = 'users';

const sign = (
	headers: Record<string, string>,
	coverHeaders: readonly string[],
	extra: Record<string, unknown> = {},
) =>
	signSubgraphToken({
		name: NAME,
		key,
		body,
		now,
		headers,
		coverHeaders,
		...extra,
	} as Parameters<typeof signSubgraphToken>[0]);

const verify = (
	token: string,
	headers: Headers | Record<string, string> | undefined,
	extra: Record<string, unknown> = {},
) =>
	verifySubgraphToken(token, {
		name: NAME,
		keys: [key],
		body,
		now,
		...(headers ? { headers } : {}),
		...extra,
	});

const SENT = { authorization: 'Bearer a', 'x-user-id': '1' };

describe('v2 token', () => {
	test('a record is read as fetch reads it: names in any case, values trimmed', async () => {
		const token = await sign({ 'X-User-Id': '  1 ' }, ['x-user-id']);
		const sent = new Headers({ 'x-user-id': '1' });
		expect(await verify(token, sent)).toMatchObject({ ok: true });
		expect(await verify(token, { 'X-USER-ID': ' 1' })).toMatchObject({
			ok: true,
		});
	});

	test('a header record the platform cannot read is refused, not thrown', async () => {
		const token = await sign({ 'x-user-id': '1' }, ['x-user-id']);
		const verdict = await verify(token, { 'x-user-id': 'a\r\nb' });
		expect(verdict).toMatchObject({
			ok: false,
			code: 'SUBGRAPH_TOKEN_INVALID',
		});
		expect((verdict as { reason: string }).reason).toBe(
			'the headers cannot be read: a value or a name is not valid in an HTTP header',
		);
		await expect(
			sign({ 'x-user-id': 'a\r\nb' }, ['x-user-id']),
		).rejects.toThrow(
			new GraxiaConfigError(
				'"headers" cannot be read: a value or a name is not valid in an HTTP header.',
			),
		);
		await expect(
			sign({ 'bad name': '1' }, ['x-user-id']),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('isHeaderName tells a header name from a string that is not one', () => {
		expect(isHeaderName('x-user-id')).toBe(true);
		expect(isHeaderName('X_Tenant')).toBe(true);
		for (const bad of ['', 'x tenant', 'a:b', 'a/b', 1, undefined])
			expect(isHeaderName(bad)).toBe(false);
	});

	test('v1 stays v1 without coverHeaders, and says so in its verdict', async () => {
		const token = await signSubgraphToken({ name: NAME, key, body, now });
		expect(token).toStartWith('v1.');
		expect(await verify(token, SENT)).toMatchObject({
			ok: true,
			version: 1,
			headers: [],
		});
	});

	test('v1 bytes are unchanged', async () => {
		expect(
			await signSubgraphToken({ name: 'products', key, body: '{}', now }),
		).toBe(
			await signSubgraphToken({
				name: 'products',
				key,
				body: '{}',
				now,
				headers: { a: 'b' },
			}),
		);
	});

	test('round trip: v2.<kid>.<exp>.<hdrs>.<sig>, names sorted, lowercased, deduplicated', async () => {
		const token = await sign(SENT, ['X-User-Id', 'authorization', 'x-user-id']);
		const parts = token.split('.');
		expect(parts).toHaveLength(5);
		expect(parts[0]).toBe('v2');
		expect(Buffer.from(parts[3] as string, 'base64url').toString()).toBe(
			'authorization,x-user-id',
		);
		expect(await verify(token, SENT)).toMatchObject({
			ok: true,
			version: 2,
			headers: ['authorization', 'x-user-id'],
		});
	});

	test('a nonce adds a segment', async () => {
		const token = await sign(SENT, ['authorization'], { nonce: 'abc' });
		const parts = token.split('.');
		expect(parts).toHaveLength(6);
		expect(parts[3]).toBe('abc');
		expect(await verify(token, SENT)).toMatchObject({ ok: true, nonce: 'abc' });
	});

	test('an empty list is the marker "-"', async () => {
		const token = await sign(SENT, []);
		expect(token.split('.')[3]).toBe('-');
		expect(await verify(token, SENT)).toMatchObject({
			ok: true,
			version: 2,
			headers: [],
		});
	});

	test('a Headers object and a case-insensitive record both verify', async () => {
		const token = await sign({ Authorization: 'Bearer a' }, ['authorization']);
		expect((await verify(token, { authorization: 'Bearer a' })).ok).toBe(true);
		expect(
			(await verify(token, new Headers({ AUTHORIZATION: 'Bearer a' }))).ok,
		).toBe(true);
	});

	test('a changed covered header fails', async () => {
		const token = await sign(SENT, ['authorization', 'x-user-id']);
		const verdict = await verify(token, { ...SENT, 'x-user-id': '2' });
		expect(verdict).toMatchObject({
			ok: false,
			code: 'SUBGRAPH_TOKEN_INVALID',
		});
	});

	test('a stripped covered header fails', async () => {
		const token = await sign(SENT, ['authorization', 'x-user-id']);
		expect(
			await verify(token, { authorization: SENT.authorization }),
		).toMatchObject({ ok: false, code: 'SUBGRAPH_TOKEN_INVALID' });
	});

	test('a covered header added after an absent signature fails', async () => {
		const token = await sign({}, ['x-user-id']);
		expect((await verify(token, {})).ok).toBe(true);
		expect((await verify(token, { 'x-user-id': '9' })).ok).toBe(false);
	});

	test('an uncovered extra header passes', async () => {
		const token = await sign(SENT, ['authorization']);
		expect(
			(await verify(token, { ...SENT, 'x-user-id': '999', 'x-other': 'z' })).ok,
		).toBe(true);
	});

	test('a v2 token verified without headers is refused when it covers a present one', async () => {
		const token = await sign(SENT, ['authorization']);
		expect((await verify(token, undefined)).ok).toBe(false);
	});

	test('the header list cannot be edited without breaking the signature', async () => {
		const token = await sign(SENT, ['authorization']);
		const parts = token.split('.');
		parts[3] = Buffer.from('x-user-id').toString('base64url');
		expect((await verify(parts.join('.'), SENT)).ok).toBe(false);
	});

	test('a v2 websocket token has an empty list', async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			now,
			coverHeaders: [],
		});
		expect(
			await verifySubgraphToken(token, {
				name: NAME,
				keys: [key],
				ws: true,
				now,
			}),
		).toMatchObject({ ok: true, version: 2, headers: [] });
	});

	test('a non-canonical list (unsorted, duplicated, bad name) is invalid', async () => {
		const token = await sign(SENT, ['authorization']);
		const parts = token.split('.');
		for (const list of ['x-b,x-a', 'x-a,x-a', 'bad name', 'X-Upper']) {
			parts[3] = Buffer.from(list).toString('base64url');
			expect((await verify(parts.join('.'), SENT)).ok).toBe(false);
		}
	});

	test('a v2 token with 32 names of 128 characters fits the length bound, a longer one is refused', async () => {
		const names = Array.from(
			{ length: 32 },
			(_, i) => `x-${String(i).padStart(2, '0')}${'a'.repeat(123)}`,
		);
		const token = await sign({}, names);
		expect(token.length).toBeGreaterThan(512);
		expect((await verify(token, {})).ok).toBe(true);
		expect((await verify(`${token}${'a'.repeat(10_000)}`, {})).ok).toBe(false);
	});
});

describe('v2 configuration errors', () => {
	test.each([
		['a name with a space', ['bad name']],
		['an empty name', ['']],
		['a name of 129 characters', ['x'.repeat(129)]],
		['33 names', Array.from({ length: 33 }, (_, i) => `x-${i}`)],
		['a name that is not a string', [1 as unknown as string]],
	])('%s throws a GraxiaConfigError', async (_label, names) => {
		await expect(sign({}, names)).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('coverHeaders without headers throws', async () => {
		await expect(
			signSubgraphToken({
				name: NAME,
				key,
				body,
				now,
				coverHeaders: ['authorization'],
			} as never),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});
});
