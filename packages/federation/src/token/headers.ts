import { GraxiaConfigError } from '@softistx/graxia';
import { bodyHash, fromBase64Url, toBase64Url, toBytes } from './encoding';

/** The headers a request carries, as a `Headers` or a plain record (names in any case). */
export type HeaderSource = Headers | Record<string, string>;

/** The most header names a token covers. */
export const MAX_COVERED_HEADERS = 32;

/** The longest header name a token covers, in characters. */
export const MAX_HEADER_NAME_LENGTH = 128;

/** What a v2 token carries in place of an empty list, so its segments stay countable. */
export const NO_HEADERS = '-';

/** An HTTP header name: a token of RFC 9110. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** Whether `name` is an HTTP header name (a token of RFC 9110), whatever its length. */
export function isHeaderName(name: unknown): name is string {
	return typeof name === 'string' && HEADER_NAME.test(name);
}

/** The headers given cannot be built into a `Headers` (a CR or LF in a value, a bad name). */
export const UNREADABLE_HEADERS =
	'the headers cannot be read: a value or a name is not valid in an HTTP header';

/** What the digest holds for a covered header the request does not carry: stripping one breaks the signature too. */
const ABSENT = '\u0000absent';

const decoder = new TextDecoder('utf-8', { fatal: true });

/** Why one header name cannot be covered, or `undefined` when it can. */
function problemOf(name: unknown): string | undefined {
	if (typeof name !== 'string') return 'is not a string';
	if (name.length === 0 || name.length > MAX_HEADER_NAME_LENGTH)
		return `is not 1 to ${MAX_HEADER_NAME_LENGTH} characters`;
	if (!isHeaderName(name)) return 'is not an HTTP header name';
	return undefined;
}

/**
 * The names a token or an option covers, checked and made canonical:
 * lower case, sorted, without duplicates. `owner` starts the messages
 * (`subgraphAuth: "signedHeaders" ...`).
 *
 * @throws {GraxiaConfigError} on a list that is not an array, a name that is not a header
 * name, or more than 32 names.
 */
export function canonicalNames(names: unknown, owner: string): string[] {
	if (!Array.isArray(names)) {
		throw new GraxiaConfigError(
			`${owner} must be an array of header names, such as ['authorization'].`,
		);
	}
	const unique = new Set<string>();
	for (const entry of names as unknown[]) {
		const problem = problemOf(entry);
		if (problem) {
			throw new GraxiaConfigError(
				`${owner} holds ${JSON.stringify(entry)}, which ${problem}.`,
			);
		}
		unique.add((entry as string).toLowerCase());
	}
	if (unique.size > MAX_COVERED_HEADERS) {
		throw new GraxiaConfigError(
			`${owner} names ${unique.size} headers; a token covers at most ${MAX_COVERED_HEADERS}.`,
		);
	}
	return [...unique].sort();
}

/** The `<hdrs>` segment of a v2 token: the names in base64url, or `-` for none. */
export function encodeNames(names: readonly string[]): string {
	return names.length === 0
		? NO_HEADERS
		: toBase64Url(toBytes(names.join(',')));
}

/** The names of a `<hdrs>` segment, or why it cannot be read (a string). Only a canonical list is read. */
export function decodeNames(segment: string): string[] | string {
	if (segment === NO_HEADERS) return [];
	const bytes = fromBase64Url(segment);
	let text: string | undefined;
	try {
		text = bytes && decoder.decode(bytes);
	} catch {
		text = undefined;
	}
	if (!text) return 'the header list is not base64url text';
	const names = text.split(',');
	if (names.length > MAX_COVERED_HEADERS) {
		return `the token covers more than ${MAX_COVERED_HEADERS} headers`;
	}
	for (const name of names) {
		if (problemOf(name) || name !== name.toLowerCase()) {
			return 'the header list holds a name that is not a lower-case header name';
		}
	}
	const sorted = [...new Set(names)].sort();
	if (sorted.join(',') !== text) {
		return 'the header list is not sorted and without duplicates';
	}
	return sorted;
}

/**
 * The SHA-256 (base64url) of the covered headers: for each name, in order,
 * `name:value` and a newline, the value being `\u0000absent` when the
 * request has no such header.
 */
export function headerDigest(
	names: readonly string[],
	source: HeaderSource | undefined,
): Promise<string> {
	// A record is read as fetch reads it: names in any case, values trimmed.
	let headers: Headers | undefined;
	try {
		headers =
			source === undefined || source instanceof Headers
				? source
				: new Headers(source);
	} catch {
		return Promise.reject(new Error(UNREADABLE_HEADERS));
	}
	return bodyHash(
		names.map((name) => `${name}:${headers?.get(name) ?? ABSENT}\n`).join(''),
	);
}
