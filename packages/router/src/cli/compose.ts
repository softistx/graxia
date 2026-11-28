import { GraxiaConfigError } from '@softistx/graxia';
import { checkSupergraph } from '@softistx/graxia-federation/compose';
import { composeAtStart } from '../compose';
import type { RouterConfig } from '../config/define';
import { signerOf } from '../security/signer';
import { CliFailure, EXIT } from './io';

const NEEDS_SUBGRAPHS =
	'compose needs the subgraphs option: the supergraph option is already composed. Add subgraphs: { name: { url } } to the config.';

/** The supergraph SDL of the config's `subgraphs`, read and composed like the router does at start. */
export async function composeConfig(config: RouterConfig): Promise<string> {
	if (config.subgraphs === undefined)
		throw new CliFailure(`router config: ${NEEDS_SUBGRAPHS}`, EXIT.usage);
	try {
		return await composeAtStart(config, signerOf(config.keys, config.signing));
	} catch (error) {
		if (error instanceof GraxiaConfigError)
			throw new CliFailure(error.message, EXIT.failed);
		throw error;
	}
}

/** The lines that say what changed between two supergraphs. */
export function changesOf(
	previousSdl: string,
	nextSdl: string,
): {
	lines: string[];
	breaking: boolean;
} {
	const result = checkSupergraph(previousSdl, nextSdl);
	if (!result.ok)
		throw new CliFailure(
			result.errors
				.map((e) => `${e.supergraph} supergraph: ${e.message}\n  Fix: ${e.fix}`)
				.join('\n'),
			// The previous file is an input the caller gave; the next one is what the config composes.
			result.errors.some((e) => e.supergraph === 'previous')
				? EXIT.usage
				: EXIT.failed,
		);
	return {
		breaking: result.breaking.length > 0,
		lines: result.changes.map(
			(c) =>
				`${c.severity.toUpperCase()} ${c.type}: ${c.message}\n  Fix: ${c.fix}`,
		),
	};
}
