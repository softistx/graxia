import type { GraphQLError } from 'graphql';
import { loadComposer } from './composer';
import { fixFor, UNCODED } from './fixes';
import { type Located, locate } from './locate';
import { assertShape, type LoadedSubgraph, loadSubgraphs } from './subgraphs';
import type {
	CompositionError,
	SupergraphResult,
	SupergraphSubgraph,
} from './types';

/** A failure of the composer itself: what it threw, or an answer with nothing in it. */
function uncoded(message: string): CompositionError {
	return { code: UNCODED, message, fix: fixFor(UNCODED), locations: [] };
}

function toError(
	error: GraphQLError,
	subgraphs: readonly LoadedSubgraph[],
): CompositionError {
	const code = error.extensions?.['code'];
	const name = typeof code === 'string' ? code : UNCODED;
	let located: Located;
	try {
		located = locate(error, subgraphs);
	} catch {
		// the position is a help, never a reason to lose the error
		located = { message: error.message, locations: [] };
	}
	const { message, coordinate, locations } = located;
	return {
		code: name,
		message,
		fix: fixFor(name),
		...(coordinate === undefined ? {} : { coordinate }),
		locations,
		...locations[0],
	};
}

/**
 * Drops an error that repeats an earlier one: the composer reports an unknown
 * directive twice, the second message a shorter form of the first. Two errors
 * with a position repeat when one message starts with the other; without a
 * position, only when the messages are equal.
 */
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
					(error.line === undefined
						? earlier.message === error.message
						: earlier.message.startsWith(body)),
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
 * prints them. A composer that throws, or answers with nothing, is one
 * `COMPOSITION_ERROR` in the same shape.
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
	assertShape(subgraphs);
	const composer = await loadComposer();
	const { loaded, errors } = await loadSubgraphs(subgraphs);
	if (errors.length > 0) return { ok: false, errors };
	let result: ReturnType<typeof composer.composeServices>;
	try {
		result = composer.composeServices(
			loaded.map(({ name, url, document }) => ({
				name,
				url,
				typeDefs: document,
			})),
		);
	} catch (cause) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			errors: [uncoded(`The composer threw instead of composing: ${reason}`)],
		};
	}
	if (result.errors && result.errors.length > 0) {
		return {
			ok: false,
			errors: withoutRepeats(
				result.errors.map((error) => toError(error, loaded)),
			),
		};
	}
	const { supergraphSdl } = result;
	if (!supergraphSdl) {
		return {
			ok: false,
			errors: [
				uncoded('The composer returned neither a supergraph nor an error.'),
			],
		};
	}
	const id = new Bun.CryptoHasher('sha256').update(supergraphSdl).digest('hex');
	return { ok: true, supergraphSdl, id };
}
