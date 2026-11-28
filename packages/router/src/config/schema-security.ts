import { z } from 'zod';
import { isRecord } from '../internal';
import { byShape, must, shape, text, whole } from './kit';

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const HEADER_NAMES = must<string[]>(
	(value) =>
		Array.isArray(value) &&
		value.every((name) => typeof name === 'string' && TOKEN.test(name)),
	'a list of header names, such as ["authorization", "x-tenant"]',
);

const FOR_SUBGRAPH = shape(
	{
		headers: HEADER_NAMES.optional(),
		responseHeaders: HEADER_NAMES.optional(),
	},
	'{ headers: ["x-tenant"] }',
);

/** `propagate`. */
export const PROPAGATE = shape(
	{
		headers: HEADER_NAMES.optional(),
		responseHeaders: HEADER_NAMES.optional(),
		perSubgraph: z
			.record(text('"products"'), FOR_SUBGRAPH, {
				error: () =>
					'must be an object of settings by subgraph name, such as { products: { headers: ["x-tenant"] } }.',
			})
			.optional(),
	},
	'{ headers: ["authorization"] }',
);

const KEY = shape(
	{
		kid: must<string>(
			(value) =>
				typeof value === 'string' &&
				value.length >= 1 &&
				value.length <= 128 &&
				!/[\r\n]/.test(value),
			'a key id of 1 to 128 characters on one line, such as "2026-11"',
		),
		secret: must<string | Uint8Array>(
			(value) =>
				(typeof value === 'string' && Buffer.byteLength(value) >= 32) ||
				(value instanceof Uint8Array && value.byteLength >= 32),
			'a secret of at least 32 bytes, such as process.env.SUBGRAPH_SECRET',
		),
	},
	'{ kid: "2026-11", secret: process.env.SUBGRAPH_SECRET }',
);

const KEY_SET = shape(
	{ current: KEY, previous: KEY.optional() },
	'{ current: { kid, secret }, previous: { kid, secret } }',
);

/** `keys`: a key, or a key set for a rotation. */
export const KEYS = byShape((value) =>
	isRecord(value) && 'current' in value ? KEY_SET : KEY,
);

/** `signing`. */
export const SIGNING = shape(
	{
		ttlSeconds: must<number>(
			(value) =>
				typeof value === 'number' && Number.isFinite(value) && value > 0,
			'a number of seconds above 0, such as 30',
		).optional(),
		version: must<number>(
			(value) => value === 1 || value === 2,
			'1 or 2',
		).optional(),
		skipHeaders: HEADER_NAMES.optional(),
		bindSocketOperation: must<boolean>(
			(value) => typeof value === 'boolean',
			'true or false',
		).optional(),
	},
	'{ ttlSeconds: 30, version: 2, skipHeaders: ["x-request-id"], bindSocketOperation: true }',
);

const STORE = must<object>(
	(value) =>
		isRecord(value) &&
		['get', 'set', 'delete'].every((name) => typeof value[name] === 'function'),
	'a KeyValueCache (get, set, delete), such as redisCache() from @softistx/graxia-redis',
);

const WARMUP = byShape((value) =>
	value === false
		? z.literal(false)
		: shape(
				{
					top: whole(1, 100_000, '20').optional(),
					budgetMs: whole(1, 2_147_483_647, '2000').optional(),
				},
				'{ top: 20, budgetMs: 2000 }',
			),
);

const PLAN_CACHE_SHAPE = shape(
	{
		store: STORE.optional(),
		keyPrefix: text('"graxia:plan:"').optional(),
		max: whole(1, 2_147_483_647, '500').optional(),
		ttlMs: whole(1, 2_147_483_647, '3600000').optional(),
		warmup: WARMUP.optional(),
	},
	'{ max: 500, ttlMs: 3600000 }',
);

/** `planCache`: `false`, or its options. */
export const PLAN_CACHE = byShape((value) =>
	value === false ? z.literal(false) : PLAN_CACHE_SHAPE,
);
