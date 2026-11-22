import type { CompositionError, CompositionErrorLocation } from './types';

/** `products.graphql:3:14 (subgraph "products")`, with what the location has. */
function where(location: CompositionErrorLocation): string {
	const { subgraph, file, line, column } = location;
	const position = line === undefined ? '' : `:${line}:${column ?? 1}`;
	if (file !== undefined) return `${file}${position} (subgraph "${subgraph}")`;
	return line === undefined
		? `subgraph "${subgraph}"`
		: `subgraph "${subgraph}"${position}`;
}

function indent(text: string): string {
	return text
		.split('\n')
		.map((line) => `  ${line}`)
		.join('\n');
}

function formatOne(error: CompositionError): string {
	const [first, ...others] = error.locations;
	const head = first ? `${where(first)}: ${error.code}` : error.code;
	return [
		head,
		...others.map((location) => `  and ${where(location)}`),
		indent(error.message),
		indent(`Fix: ${error.fix}`),
	].join('\n');
}

/**
 * The errors of a refused composition as text for a terminal or a thrown
 * error: one block per error with its place (`file:line:column`, the
 * subgraph), its code, the composer's message and the fix.
 *
 * @example
 * // The subgraphs do not compose (1 error).
 * //
 * // products.graphql:4:3 (subgraph "products"): INVALID_FIELD_SHARING
 * //   and reviews.graphql:3:3 (subgraph "reviews")
 * //   Non-shareable field "Product.name" is resolved from multiple subgraphs: ...
 * //   Fix: Add @shareable to the field in every subgraph that resolves it, ...
 * formatCompositionErrors(result.errors);
 */
export function formatCompositionErrors(
	errors: readonly CompositionError[],
): string {
	const count = `${errors.length} error${errors.length === 1 ? '' : 's'}`;
	return [
		`The subgraphs do not compose (${count}).`,
		...errors.map(formatOne),
	].join('\n\n');
}
