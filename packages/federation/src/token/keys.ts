import { GraxiaConfigError } from '@softistx/graxia';
import { toBytes } from './encoding';

/** The fewest bytes a secret may have: the output size of SHA-256. */
export const MIN_SECRET_BYTES = 32;

/** One HMAC key shared by the router and a subgraph. */
export interface SubgraphKey {
	/** The key's id, sent in the token so the subgraph picks the right secret. One line, 1 to 128 characters. */
	kid: string;
	/** The shared secret: at least 32 bytes (a string counts its UTF-8 bytes). */
	secret: string | Uint8Array;
}

/**
 * The keys of a rotation. The router signs with `current`; a subgraph accepts
 * `current` and `previous`, so a new key can reach every subgraph before the
 * router starts signing with it.
 */
export interface SubgraphKeySet {
	current: SubgraphKey;
	previous?: SubgraphKey | undefined;
}

/** The keys a subgraph accepts: a key set, or a list of keys. */
export type SubgraphKeys = SubgraphKeySet | readonly SubgraphKey[];

const imported = new WeakMap<SubgraphKey, Promise<CryptoKey>>();

/** Whether a value fits on one line of the signed text. */
export function isOneLine(value: unknown, max: number): value is string {
	return (
		typeof value === 'string' &&
		value.length > 0 &&
		value.length <= max &&
		!/[\r\n]/.test(value)
	);
}

/** @throws {GraxiaConfigError} when the key has no usable `kid` or a secret under 32 bytes. */
export function assertKey(key: SubgraphKey): void {
	if (typeof key !== 'object' || key === null || !isOneLine(key.kid, 128)) {
		throw new GraxiaConfigError(
			'A subgraph key needs a "kid": one line of 1 to 128 characters, such as "2026-11".',
		);
	}
	const { secret } = key;
	const size =
		typeof secret === 'string'
			? toBytes(secret).byteLength
			: secret instanceof Uint8Array
				? secret.byteLength
				: 0;
	if (size < MIN_SECRET_BYTES) {
		throw new GraxiaConfigError(
			`The secret of the subgraph key "${key.kid}" must be at least ${MIN_SECRET_BYTES} bytes; generate one with crypto.getRandomValues(new Uint8Array(32)).`,
		);
	}
}

/**
 * Checks the key `signSubgraphToken` would sign with, without signing: a
 * caller that signs later (a router, at its first call) can refuse a bad key
 * when it starts. Of a key set, `current` is checked.
 *
 * @example
 * assertSigningKey({ kid: '2026-11', secret: process.env.SUBGRAPH_SECRET ?? '' });
 * @throws {GraxiaConfigError} when the value is not a key or a key set, the
 * key has no usable `kid`, or its secret is under 32 bytes.
 */
export function assertSigningKey(key: SubgraphKey | SubgraphKeySet): void {
	if (typeof key !== 'object' || key === null) {
		throw new GraxiaConfigError(
			'A signing key must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		);
	}
	assertKey('current' in key ? key.current : key);
}

const NO_KEY =
	'No subgraph key was given: pass the key the router signs with, { kid, secret }.';

/** The keys a subgraph accepts, as a list: `current` first. */
export function listKeys(keys: SubgraphKeys): readonly SubgraphKey[] {
	if (typeof keys !== 'object' || keys === null) {
		throw new GraxiaConfigError(NO_KEY);
	}
	if (!Array.isArray(keys) && (keys as SubgraphKeySet).current == null) {
		throw new GraxiaConfigError(
			'The subgraph key set has no "current" key: pass keys: { current: { kid, secret } }, with "previous" beside it during a rotation.',
		);
	}
	const list = Array.isArray(keys)
		? (keys as readonly SubgraphKey[])
		: [
				(keys as SubgraphKeySet).current,
				...((keys as SubgraphKeySet).previous
					? [(keys as SubgraphKeySet).previous as SubgraphKey]
					: []),
			];
	if (list.length === 0) {
		throw new GraxiaConfigError(NO_KEY);
	}
	const seen = new Set<string>();
	for (const key of list) {
		assertKey(key);
		if (seen.has(key.kid)) {
			throw new GraxiaConfigError(
				`Two subgraph keys share the kid "${key.kid}"; give each key its own kid.`,
			);
		}
		seen.add(key.kid);
	}
	return list;
}

/** The HMAC-SHA256 `CryptoKey` of a key, imported once per key object. */
export function hmacKey(key: SubgraphKey): Promise<CryptoKey> {
	let pending = imported.get(key);
	if (!pending) {
		assertKey(key);
		pending = crypto.subtle.importKey(
			'raw',
			toBytes(key.secret),
			{ name: 'HMAC', hash: 'SHA-256' },
			false,
			['sign', 'verify'],
		);
		imported.set(key, pending);
	}
	return pending;
}
