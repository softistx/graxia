import { type DocumentNode, parse, print } from 'graphql';

/** The text of each document seen, normalized: a document object is printed once. */
const printed = new WeakMap<DocumentNode, string>();

/** The document as graphql prints it: whitespace, comments and commas no longer tell two documents apart. */
export function normalize(document: DocumentNode | string): string {
	if (typeof document === 'string') return print(parse(document));
	let text = printed.get(document);
	if (text === undefined) {
		text = print(document);
		printed.set(document, text);
	}
	return text;
}

/** The SHA-256 of `text` in hexadecimal. */
export function sha256(text: string): string {
	return new Bun.CryptoHasher('sha256').update(text).digest('hex');
}

/** The prefix of every key the plan cache writes to its store. */
export const KEY_PREFIX = 'graxia:plan:';

/**
 * The key of a plan: the supergraph's id (a swap changes it, so no plan
 * outlives its supergraph), the hash of the normalized document and the
 * operation name.
 */
export function planKey(
	supergraphId: string,
	text: string,
	operationName: string | null,
): string {
	return `${KEY_PREFIX}${supergraphId}:${sha256(text)}:${operationName ?? ''}`;
}
