import { type DocumentNode, Kind, parse, print, visit } from 'graphql';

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

/** The prefix of the keys the plan cache writes to its store, unless `planCache.keyPrefix` says otherwise. */
export const DEFAULT_KEY_PREFIX = 'graxia:plan:';

/**
 * The key of a plan: the supergraph's id (a swap changes it, so no plan
 * outlives its supergraph), the hash of the normalized document and the
 * operation name.
 */
export function planKey(
	prefix: string,
	supergraphId: string,
	text: string,
	operationName: string | null,
): string {
	return `${prefix}${supergraphId}:${sha256(text)}:${operationName ?? ''}`;
}

const literals = new WeakMap<DocumentNode, boolean>();

/**
 * Whether the document holds a value of its own (a number, a string, a list or
 * an object written in it). Such a document may carry data, so its text is
 * never written to the shared store.
 */
export function hasLiterals(document: DocumentNode): boolean {
	let found = literals.get(document);
	if (found === undefined) {
		found = false;
		visit(document, {
			enter(node) {
				if (
					node.kind === Kind.INT ||
					node.kind === Kind.FLOAT ||
					node.kind === Kind.STRING ||
					node.kind === Kind.LIST ||
					node.kind === Kind.OBJECT
				)
					found = true;
			},
		});
		literals.set(document, found);
	}
	return found;
}
