import type { GraphQLError } from 'graphql';
import { loadComposer } from './composer';
import { fixFor } from './fixes';
import { locate } from './locate';
import { type LoadedSubgraph, loadSubgraphs } from './subgraphs';
import type {
	CompositionError,
	SupergraphResult,
	SupergraphSubgraph,
} from './types';

function toError(
	error: GraphQLError,
	subgraphs: readonly LoadedSubgraph[],
): CompositionError {
	const code = error.extensions?.['code'];
	const { message, coordinate, locations } = locate(error, subgraphs);
	const name = typeof code === 'string' ? code : 'COMPOSITION_ERROR';
	return {
		code: name,
		message,
		fix: fixFor(name),
		...(coordinate === undefined ? {} : { coordinate }),
		locations,
		...locations[0],
	};
}

/** Drops an error that repeats an earlier one at the same place: the composer reports an unknown directive twice. */
function withoutRepeats(
	errors: readonly CompositionError[],
): readonly CompositionError[] {
	return errors.filter((error, index) => {
		const body = error.message.replace(/\.$/, '');
		return !errors
			.slice(0, index)
			.some(
				(earlier) =>
					earlier.code === error.code &&
					earlier.subgraph === error.subgraph &&
					earlier.line === error.line &&
					earlier.column === error.column &&
					earlier.message.startsWith(body),
			);
	});
}

/**
 * Composes subgraphs into a supergraph with `@theguild/federation-composition`
 * (MIT, an optional peer). Each subgraph gives its `name`, its `url` and its
 * SDL as `typeDefs` or as the path of a `file`.
 *
 * A composition that fails resolves, it does not throw: `ok` is `false` and
 * each error has the composer's `code` and `message`, the `subgraph`, `file`,
 * `line` and `column` it points at, and a `fix`. `formatCompositionErrors`
 * prints them.
 *
 * @example
 * const result = await composeSupergraph([
 *   { name: 'products', url: 'http://products.internal/graphql', file: 'products.graphql' },
 *   { name: 'reviews', url: 'http://reviews.internal/graphql', file: 'reviews.graphql' },
 * ]);
 * if (!result.ok) throw new Error(formatCompositionErrors(result.errors));
 * await Bun.write('supergraph.graphql', result.supergraphSdl);
 *
 * @throws {GraxiaConfigError} when the peer is not installed, or on a wrong
 * list: empty, a missing or repeated name, a missing url, both or neither of
 * `typeDefs` and `file`, a file that does not exist.
 */
export async function composeSupergraph(
	subgraphs: readonly SupergraphSubgraph[],
): Promise<SupergraphResult> {
	const { loaded, errors } = await loadSubgraphs(subgraphs);
	if (errors.length > 0) return { ok: false, errors };
	const composer = await loadComposer();
	const result = composer.composeServices(
		loaded.map(({ name, url, document }) => ({
			name,
			url,
			typeDefs: document,
		})),
	);
	if (result.errors && result.errors.length > 0) {
		return {
			ok: false,
			errors: withoutRepeats(
				result.errors.map((error) => toError(error, loaded)),
			),
		};
	}
	const supergraphSdl = result.supergraphSdl ?? '';
	const id = new Bun.CryptoHasher('sha256').update(supergraphSdl).digest('hex');
	return { ok: true, supergraphSdl, id };
}
