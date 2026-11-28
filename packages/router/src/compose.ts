import { GraxiaConfigError } from '@softistx/graxia';
import {
	composeSupergraph,
	formatCompositionErrors,
} from '@softistx/graxia-federation/compose';
import { SUBGRAPH_TOKEN_HEADER } from '@softistx/graxia-federation/token';
import { SubgraphError } from './errors';
import { callSubgraph, defaultHeaders } from './executor/call';
import type { SubgraphResult } from './executor/response';
import {
	type RouterSubgraph,
	reach,
	resolveSubgraphs,
	type SubgraphOptions,
} from './resolve';
import type { Signer } from './security/signer';
import { readSubgraphs } from './subgraphs';

const NO_SOURCE =
	'createRouter needs the supergraph option (the supergraph SDL, as a string) or the subgraphs option (the subgraphs to compose at start, by name).';

const SERVICE = JSON.stringify({ query: '{ _service { sdl } }' });

const SDL_FIX =
	'Check that it is a federation subgraph (createSubgraphSchema) that answers { _service { sdl } }. When it has subgraphAuth, or introspection off, set keys in createRouter to a key it accepts. The sdl of a url entry can also be given in the subgraphs option.';

function noSdl(name: string, reason: string, cause?: unknown): Error {
	return new GraxiaConfigError(
		`The router could not read the SDL of the ${name} subgraph: ${reason} ${SDL_FIX}`,
		{ cause },
	);
}

/** Why a `_service` answer holds no SDL: its first error, or that it has no `sdl`. */
function reasonOf({ errors }: SubgraphResult): string {
	const first = errors?.[0];
	if (!first) return 'its answer has no _service.sdl.';
	const code = first.extensions?.['code'];
	return `it answered ${JSON.stringify(first.message)}${typeof code === 'string' ? ` (${code})` : ''}.`;
}

/** Asks a subgraph for its SDL with `{ _service { sdl } }`, signed when the router has keys. */
async function readSdl(
	subgraph: RouterSubgraph,
	sign: Signer | undefined,
	cancelled: AbortSignal,
): Promise<string> {
	const { name, timeoutMs, maxResponseBytes } = subgraph;
	const target = {
		subgraph: name,
		timeoutMs,
		maxResponseBytes,
		...reach(subgraph),
	};
	const headers = defaultHeaders();
	// No operation is behind this call, so no phase runs: it is signed here.
	if (sign)
		headers.set(SUBGRAPH_TOKEN_HEADER, await sign(name, SERVICE, { headers }));
	const result = await callSubgraph(target, SERVICE, cancelled, headers).catch(
		(error: unknown) => {
			if (!(error instanceof SubgraphError)) throw error;
			throw noSdl(name, error.message, error);
		},
	);
	const service = result.data?.['_service'] as { sdl?: unknown } | undefined;
	if (typeof service?.sdl === 'string' && service.sdl.trim() !== '')
		return service.sdl;
	throw noSdl(name, reasonOf(result), result.errors?.[0]);
}

/**
 * Composes the supergraph of the `subgraphs` option: the options are checked
 * at once (a `GraxiaConfigError` is thrown), then each SDL is read (the `sdl`
 * given, or a signed `{ _service { sdl } }`) and the subgraphs are composed.
 * The promise rejects with a `GraxiaConfigError`: an SDL that could not be
 * read, or the composition errors as `formatCompositionErrors` prints them.
 * Aborting `reads` cancels the pending SDL reads: the promise then rejects
 * with the abort's reason. A name in `files` is composed from the SDL file
 * at that path, whatever else the subgraph gives, and its composition errors
 * name the file and the line (`graxia-router dev` passes `dev.sdl`).
 */
export function composeAtStart(
	options: SubgraphOptions,
	sign: Signer | undefined,
	reads: AbortController = new AbortController(),
	files: ReadonlyMap<string, string> = new Map(),
): Promise<string> {
	const sources = readSubgraphs(options.subgraphs);
	if (sources.size === 0) throw new GraxiaConfigError(NO_SOURCE);
	const subgraphs = resolveSubgraphs(
		[...sources.keys()].map((name) => ({ name, url: '' })),
		options,
	);
	return (async () => {
		const services = await Promise.all(
			[...subgraphs.values()].map(async (subgraph) => {
				const { name, url } = subgraph;
				const file = files.get(name);
				if (file !== undefined) return { name, url, file };
				return {
					name,
					url,
					typeDefs:
						sources.get(name)?.sdl ??
						(await readSdl(subgraph, sign, reads.signal)),
				};
			}),
		).catch((error: unknown) => {
			// Given up by its owner: the abort's reason, not the read it interrupted.
			if (reads.signal.aborted) throw reads.signal.reason;
			// One SDL that cannot be read fails the start: the other reads are cancelled.
			reads.abort();
			throw error;
		});
		reads.signal.throwIfAborted();
		const composed = await composeSupergraph(services);
		reads.signal.throwIfAborted();
		if (composed.ok) return composed.supergraphSdl;
		throw new GraxiaConfigError(formatCompositionErrors(composed.errors), {
			cause: composed.errors,
		});
	})();
}
