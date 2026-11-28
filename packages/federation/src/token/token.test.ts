import { describe, expect, test } from 'bun:test';
import { createHash, createHmac } from 'node:crypto';
import { GraxiaConfigError } from '@softistx/graxia';
import {
	DEFAULT_MAX_TTL_SECONDS,
	DEFAULT_SKEW_SECONDS,
	DEFAULT_TOKEN_TTL_SECONDS,
	FEDERATION_ERROR_CODES,
	operationDigest,
	type SubgraphKey,
	type SubgraphTokenVerdict,
	signSubgraphToken,
	verifySubgraphToken,
} from './index';

const SECRET = 'graxia-test-secret-0123456789abcdef';
const key: SubgraphKey = { kid: '2026-11', secret: SECRET };
const older: SubgraphKey = {
	kid: '2026-10',
	secret: 'graxia-older-secret-0123456789abcdef',
};
const body = '{"query":"{ _service { sdl } }"}';
/** 2027-01-15T08:00:00Z. */
const T0 = 1_800_000_000;
const at = (seconds: number) => () => seconds * 1000;
const now = at(T0);
/** The WebSocket subject, replacing the body of the helpers below. */
const WS = { body: undefined, ws: true } as object;

/** A verdict that is a refusal, narrowed. */
const refusalOf = (verdict: SubgraphTokenVerdict) => {
	if (verdict.ok) throw new Error('expected a refusal');
	return verdict;
};

describe('signSubgraphToken: vectors', () => {
	// Computed outside this package with node:crypto; a change here is a
	// change of the wire format, which a router of another version signs.
	test('a body', async () => {
		expect(await signSubgraphToken({ name: 'products', key, body, now })).toBe(
			'v1.MjAyNi0xMQ.1800000030.3Q7b18fidM89rBefeMTsGQZBPRtuTgoac1qtAy59eMs',
		);
	});

	test('a WebSocket', async () => {
		expect(
			await signSubgraphToken({ name: 'products', key, ws: true, now }),
		).toBe(
			'v1.MjAyNi0xMQ.1800000030.xMjsiTDZkfp4Kf5BihSxXrgfZTWYWe8cOETUky2DEGc',
		);
	});

	test('a nonce', async () => {
		expect(
			await signSubgraphToken({
				name: 'products',
				key,
				body,
				now,
				nonce: 'bm9uY2UtMQ',
			}),
		).toBe(
			'v1.MjAyNi0xMQ.1800000030.bm9uY2UtMQ.b4VmiKfcieIRJXzagW_TGExto_TcUwzToYgEKiOjkz8',
		);
	});

	test('the signature is the HMAC-SHA256 the guide describes', async () => {
		const token = await signSubgraphToken({
			name: 'reviews',
			key: older,
			body: 'été',
			ttlSeconds: 10,
			now,
		});
		const hash = createHash('sha256').update('été').digest('base64url');
		const text = ['v1', older.kid, 'reviews', String(T0 + 10), hash].join('\n');
		const signature = createHmac('sha256', older.secret)
			.update(text)
			.digest('base64url');
		expect(token).toBe(
			`v1.${Buffer.from(older.kid).toString('base64url')}.${T0 + 10}.${signature}`,
		);
	});

	test('bytes and text of one body sign alike, and so do a key and a key set', async () => {
		const fromText = await signSubgraphToken({ name: 'a', key, body, now });
		const fromBytes = await signSubgraphToken({
			name: 'a',
			key: { current: { ...key, secret: new TextEncoder().encode(SECRET) } },
			body: new TextEncoder().encode(body),
			now,
		});
		expect(fromBytes).toBe(fromText);
	});

	test('nonce: true draws a new value each time', async () => {
		const sign = () =>
			signSubgraphToken({ name: 'a', key, body, now, nonce: true });
		const [first, second] = [await sign(), await sign()];
		expect(first.split('.')).toHaveLength(5);
		expect(first).not.toBe(second);
	});

	test('the defaults are 30 seconds of life and 5 of skew', () => {
		expect(DEFAULT_TOKEN_TTL_SECONDS).toBe(30);
		expect(DEFAULT_SKEW_SECONDS).toBe(5);
	});
});

describe('verifySubgraphToken', () => {
	const sign = (over: Partial<Parameters<typeof signSubgraphToken>[0]> = {}) =>
		signSubgraphToken({
			name: 'products',
			key,
			body,
			now,
			...over,
		} as Parameters<typeof signSubgraphToken>[0]);
	const verify = (
		token: unknown,
		over: Partial<Parameters<typeof verifySubgraphToken>[1]> = {},
	) =>
		verifySubgraphToken(token, {
			name: 'products',
			keys: { current: key },
			body,
			now,
			...over,
		} as Parameters<typeof verifySubgraphToken>[1]);

	test('accepts the token of the same name, key and body', async () => {
		expect(await verify(await sign())).toEqual({
			ok: true,
			kid: '2026-11',
			exp: T0 + 30,
			version: 1,
			headers: [],
		});
		expect(await verify(await sign({ nonce: 'abc' }))).toEqual({
			ok: true,
			kid: '2026-11',
			exp: T0 + 30,
			nonce: 'abc',
			version: 1,
			headers: [],
		});
	});

	test('a tampered body is refused', async () => {
		const verdict = refusalOf(await verify(await sign(), { body: `${body} ` }));
		expect(verdict.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(verdict.reason).toContain('signature');
	});

	test('a token for another subgraph is refused', async () => {
		expect(refusalOf(await verify(await sign({ name: 'reviews' }))).code).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
	});

	test('a body token does not open a WebSocket, nor the reverse', async () => {
		expect((await verify(await sign(), WS)).ok).toBe(false);
		const ws = await sign(WS);
		expect((await verify(ws)).ok).toBe(false);
		expect((await verify(ws, WS)).ok).toBe(true);
	});

	test('a changed expiry, key id or nonce breaks the signature', async () => {
		const [v, kid, exp, nonce, sig] = (await sign({ nonce: 'abc' })).split(
			'.',
		) as [string, string, string, string, string];
		const later = [v, kid, String(Number(exp) + 60), nonce, sig].join('.');
		const renonced = [v, kid, exp, 'abd', sig].join('.');
		const stripped = [v, kid, exp, sig].join('.');
		for (const token of [later, renonced, stripped]) {
			expect(refusalOf(await verify(token)).code).toBe(
				'SUBGRAPH_TOKEN_INVALID',
			);
		}
	});

	test('expiry: good until exp plus the skew, expired after', async () => {
		const token = await sign();
		expect((await verify(token, { now: at(T0 + 30) })).ok).toBe(true);
		expect((await verify(token, { now: at(T0 + 35) })).ok).toBe(true);
		const late = refusalOf(await verify(token, { now: at(T0 + 36) }));
		expect(late.code).toBe('SUBGRAPH_TOKEN_EXPIRED');
		expect((await verify(token, { now: at(T0 + 31), skewSeconds: 0 })).ok).toBe(
			false,
		);
		expect(
			(await verify(token, { now: at(T0 + 90), skewSeconds: 60 })).ok,
		).toBe(true);
	});

	test('a token that lives past maxTtlSeconds is invalid', async () => {
		expect(DEFAULT_MAX_TTL_SECONDS).toBe(300);
		const edge = await sign({ ttlSeconds: 305 });
		expect((await verify(edge)).ok).toBe(true);
		const long = refusalOf(await verify(await sign({ ttlSeconds: 306 })));
		expect(long.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(long.reason).toContain('maxTtlSeconds');
		const token = await sign({ ttlSeconds: 60 });
		expect((await verify(token, { maxTtlSeconds: 60 })).ok).toBe(true);
		expect(
			(await verify(token, { maxTtlSeconds: 50, skewSeconds: 0 })).ok,
		).toBe(false);
		// Later, the same token is within its life again.
		expect(
			(await verify(token, { maxTtlSeconds: 50, now: at(T0 + 10) })).ok,
		).toBe(true);
	});

	test('the reason quotes an unknown key id as JSON', async () => {
		const verdict = refusalOf(
			await verify(await sign({ key: { ...older, kid: 'a"b' } })),
		);
		expect(verdict.reason).toBe('no key has the kid "a\\"b"');
	});

	test('an expired token with a wrong signature is invalid, not expired', async () => {
		const verdict = refusalOf(
			await verify(await sign(), { now: at(T0 + 600), body: 'other' }),
		);
		expect(verdict.code).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('rotation: current and previous are both accepted, an unknown key id is not', async () => {
		const keys = { current: key, previous: older };
		expect((await verify(await sign(), { keys })).ok).toBe(true);
		expect((await verify(await sign({ key: older }), { keys })).ok).toBe(true);
		expect(
			(await verify(await sign({ key: older }), { keys: [key, older] })).ok,
		).toBe(true);
		const retired = refusalOf(await verify(await sign({ key: older })));
		expect(retired.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(retired.reason).toContain('2026-10');
	});

	test('a key id reused with another secret is refused', async () => {
		const token = await sign({
			key: { kid: key.kid, secret: older.secret },
		});
		expect((await verify(token)).ok).toBe(false);
	});

	test.each([
		['nothing', undefined],
		['a number', 12],
		['an empty string', ''],
		['three segments', 'v1.MjAyNi0xMQ.1800000030'],
		['six segments', 'v1.a.1.b.c.d'],
		[
			'another version',
			'v2.MjAyNi0xMQ.1800000030.3Q7b18fidM89rBefeMTsGQZBPRtuTgoac1qtAy59eMs',
		],
		[
			'a key id that is not base64url',
			'v1.M+Ay.1800000030.3Q7b18fidM89rBefeMTsGQZBPRtuTgoac1qtAy59eMs',
		],
		[
			'an expiry that is not a number',
			'v1.MjAyNi0xMQ.soon.3Q7b18fidM89rBefeMTsGQZBPRtuTgoac1qtAy59eMs',
		],
		['a short signature', 'v1.MjAyNi0xMQ.1800000030.3Q7b18fidM89'],
		[
			'a token over 512 characters',
			`v1.MjAyNi0xMQ.1800000030.${'a'.repeat(600)}`,
		],
	])('%s is invalid, without throwing', async (_label, token) => {
		expect(refusalOf(await verify(token)).code).toBe('SUBGRAPH_TOKEN_INVALID');
	});
});

describe('configuration errors', () => {
	const short: SubgraphKey = { kid: 'k', secret: 'too-short' };

	test('a secret under 32 bytes', async () => {
		await expect(
			signSubgraphToken({ name: 'a', key: short, body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
		await expect(
			verifySubgraphToken('x', { name: 'a', keys: [short], body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('a name or a key id that is not one line', async () => {
		await expect(
			signSubgraphToken({ name: 'a\nb', key, body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
		await expect(
			signSubgraphToken({ name: '', key, body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
		await expect(
			signSubgraphToken({ name: 'a', key: { ...key, kid: 'a\nb' }, body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('no key, or two keys with one key id', async () => {
		await expect(
			verifySubgraphToken('x', { name: 'a', keys: [], body }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
		await expect(
			verifySubgraphToken('x', {
				name: 'a',
				keys: { current: key, previous: { ...older, kid: key.kid } },
				body,
			}),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('a skew or a longest life out of range', async () => {
		for (const skewSeconds of [Number.NaN, Infinity, -1]) {
			await expect(
				verifySubgraphToken('x', { name: 'a', keys: [key], body, skewSeconds }),
			).rejects.toThrow('"skewSeconds" must be zero or a positive number');
		}
		for (const maxTtlSeconds of [Number.NaN, Infinity, 0, -1]) {
			await expect(
				verifySubgraphToken('x', {
					name: 'a',
					keys: [key],
					body,
					maxTtlSeconds,
				}),
			).rejects.toBeInstanceOf(GraxiaConfigError);
		}
	});

	test('a key set without its current key', async () => {
		await expect(
			verifySubgraphToken('x', {
				name: 'a',
				keys: { previous: key } as never,
				body,
			}),
		).rejects.toThrow('The subgraph key set has no "current" key');
	});

	test('a ttl or a nonce out of range', async () => {
		await expect(
			signSubgraphToken({ name: 'a', key, body, ttlSeconds: 0 }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
		await expect(
			signSubgraphToken({ name: 'a', key, body, nonce: 'a.b' }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});
});

test('the three codes are listed', () => {
	expect([...FEDERATION_ERROR_CODES]).toEqual([
		'SUBGRAPH_TOKEN_REQUIRED',
		'SUBGRAPH_TOKEN_INVALID',
		'SUBGRAPH_TOKEN_EXPIRED',
	]);
});

describe('a WebSocket token bound to its operation (v3)', () => {
	const headers = new Headers({ 'x-tenant': 'a' });
	const operation = { query: '{ hello }', variables: { b: 1, a: 2 } };
	const sign = (over: { nonce?: string } = {}) =>
		signSubgraphToken({
			name: 'products',
			key,
			ws: true,
			operation,
			coverHeaders: ['x-tenant'],
			headers,
			now,
			...over,
		});
	const verify = (
		token: unknown,
		over: Partial<Parameters<typeof verifySubgraphToken>[1]> = {},
	) =>
		verifySubgraphToken(token, {
			name: 'products',
			keys: { current: key },
			ws: true,
			headers,
			now,
			...over,
		} as Parameters<typeof verifySubgraphToken>[1]);

	test('signs v3 and the verdict carries the operation digest', async () => {
		const token = await sign();
		expect(token).toStartWith('v3.');
		const verdict = await verify(token);
		expect(verdict).toMatchObject({
			ok: true,
			version: 3,
			operation: await operationDigest(operation),
		});
	});

	test('a swapped operation segment breaks the signature', async () => {
		const parts = (await sign()).split('.');
		const other = await operationDigest({ query: '{ other }' });
		parts[parts.length - 2] = other;
		expect(refusalOf(await verify(parts.join('.'))).code).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
	});

	test('a v3 token is invalid for a body', async () => {
		const verdict = refusalOf(
			await verifySubgraphToken(await sign(), {
				name: 'products',
				keys: { current: key },
				body,
				headers,
				now,
			}),
		);
		expect(verdict.code).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('signing an operation with a body is a configuration error', async () => {
		await expect(
			// @ts-expect-error an operation binds a WebSocket, not a body
			signSubgraphToken({
				name: 'products',
				key,
				body,
				operation,
				coverHeaders: [],
			}),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('signing an operation without coverHeaders is a configuration error', async () => {
		await expect(
			// @ts-expect-error an operation needs coverHeaders (an empty list is fine)
			signSubgraphToken({ name: 'products', key, ws: true, operation }),
		).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('a nonce is carried and verified', async () => {
		const verdict = await verify(await sign({ nonce: 'abc' }));
		expect(verdict).toMatchObject({ ok: true, nonce: 'abc', version: 3 });
	});
});

describe('bound tokens: vectors', () => {
	// Computed outside this package with node:crypto (see the comments); a
	// change here is a change of the wire format.
	const fixed = {
		name: 'products',
		key,
		nonce: 'bm9uY2UtMQ',
		now,
		coverHeaders: ['x-tenant'],
		headers: new Headers({ 'x-tenant': 'a' }),
	};
	const operation = {
		operationName: 'Q',
		query: 'query Q($a: Int) { a(x: $a) }',
		variables: { z: '\u00e9', a: [1, { c: null, b: 2 }] },
	};

	test('a v2 token with a nonce and a covered header', async () => {
		expect(await signSubgraphToken({ ...fixed, body })).toBe(
			'v2.MjAyNi0xMQ.1800000030.bm9uY2UtMQ.eC10ZW5hbnQ.YZmo9G-pjW57QnYpgq1Oc-HZ1Uamy99ptc-Z4QFLdpI',
		);
	});

	test('a v3 token over an operation', async () => {
		expect(await signSubgraphToken({ ...fixed, ws: true, operation })).toBe(
			'v3.MjAyNi0xMQ.1800000030.bm9uY2UtMQ.eC10ZW5hbnQ.-fBrLvHQ0HKImpGiLjiM-rRenoBIYASCRXCAP89sZFc.QD-oFlMOEVAab952muhExhOGxCvcIR_kKTNOBBKhUhc',
		);
	});

	test('an operation digest with nested variables and an operation name', async () => {
		// SHA-256 of {"operationName":"Q","query":"query Q($a: Int) { a(x: $a) }","variables":{"a":[1,{"b":2,"c":null}],"z":"é"}}
		expect(await operationDigest(operation)).toBe(
			'-fBrLvHQ0HKImpGiLjiM-rRenoBIYASCRXCAP89sZFc',
		);
		// SHA-256 of {"operationName":null,"query":"subscription { tick }","variables":{}}
		expect(await operationDigest({ query: 'subscription { tick }' })).toBe(
			'ruCVqLwVrr_Q0DDxV3FYAFARVhCH65yk978Y42949N0',
		);
	});

	test('an operation segment of 42 characters is invalid', async () => {
		const parts = (
			await signSubgraphToken({ ...fixed, ws: true, operation })
		).split('.');
		parts[parts.length - 2] = (parts[parts.length - 2] ?? '').slice(0, 42);
		const verdict = await verifySubgraphToken(parts.join('.'), {
			name: 'products',
			keys: { current: key },
			ws: true,
			headers: fixed.headers,
			now,
		});
		expect(refusalOf(verdict).code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(refusalOf(verdict).reason).toContain('43 characters');
	});
});

describe('operationDigest', () => {
	test('is 43 base64url characters and stable', async () => {
		const digest = await operationDigest({ query: '{ a }' });
		expect(digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(await operationDigest({ query: '{ a }' })).toBe(digest);
	});

	test('ignores key order and treats absent, null and empty variables alike', async () => {
		const first = await operationDigest({
			query: '{ a }',
			variables: { x: { b: 1, a: [1, 2] }, y: 'z' },
		});
		const second = await operationDigest({
			variables: { y: 'z', x: { a: [1, 2], b: 1 } },
			query: '{ a }',
		});
		expect(second).toBe(first);
		const bare = await operationDigest({ query: '{ a }' });
		expect(await operationDigest({ query: '{ a }', variables: {} })).toBe(bare);
		expect(
			await operationDigest({
				query: '{ a }',
				variables: null as unknown as undefined,
			}),
		).toBe(bare);
	});

	test('differs on the operation name, the query and the variables', async () => {
		const base = await operationDigest({ query: '{ a }' });
		expect(
			await operationDigest({ query: '{ a }', operationName: 'A' }),
		).not.toBe(base);
		expect(await operationDigest({ query: '{ b }' })).not.toBe(base);
		expect(
			await operationDigest({ query: '{ a }', variables: { x: 1 } }),
		).not.toBe(base);
		expect(
			await operationDigest({ query: '{ a }', variables: { x: [1, 2] } }),
		).not.toBe(
			await operationDigest({ query: '{ a }', variables: { x: [2, 1] } }),
		);
	});
});
