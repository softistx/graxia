const encoder = new TextEncoder();

/** A value made only of the base64url alphabet, without padding. */
export const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The UTF-8 bytes of a string, or a copy of the bytes given. */
export function toBytes(value: string | Uint8Array): Uint8Array<ArrayBuffer> {
	return typeof value === 'string'
		? encoder.encode(value)
		: new Uint8Array(value);
}

/** Bytes as base64url without padding. */
export function toBase64Url(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString('base64url');
}

/** The bytes of a base64url value, `undefined` when it is not one. */
export function fromBase64Url(
	value: string,
): Uint8Array<ArrayBuffer> | undefined {
	return BASE64URL.test(value)
		? new Uint8Array(Buffer.from(value, 'base64url'))
		: undefined;
}

/** The SHA-256 of a body, as base64url: what a token signs in place of the body. */
export async function bodyHash(body: string | Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', toBytes(body));
	return toBase64Url(new Uint8Array(digest));
}
