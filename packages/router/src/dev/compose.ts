import { relative } from 'node:path';
import { GraxiaConfigError } from '@softistx/graxia';
import type { CompositionError } from '@softistx/graxia-federation/compose';
import { composeAtStart } from '../compose';
import type { RouterConfig } from '../config/define';
import { signerOf } from '../security/signer';
import type { DevError } from './events';

/** What one recomposition gave. */
export type Composed =
	| { readonly ok: true; readonly sdl: string }
	| {
			readonly ok: false;
			readonly errors: readonly DevError[];
			/** The errors as a terminal prints them, each with its file, line and fix. */
			readonly text: string;
	  };

const UNREADABLE_FIX =
	'Check that each subgraph in dev.commands or subgraphs is running and answers { _service { sdl } }, and that each file of dev.sdl exists, then save again.';

function fileLine(error: CompositionError): DevError {
	return {
		code: error.code,
		message: error.message,
		fix: error.fix,
		...(error.subgraph === undefined ? {} : { subgraph: error.subgraph }),
		...(error.file === undefined
			? {}
			: { file: relative(process.cwd(), error.file) }),
		...(error.line === undefined ? {} : { line: error.line }),
		...(error.column === undefined ? {} : { column: error.column }),
	};
}

const isComposition = (cause: unknown): cause is CompositionError[] =>
	Array.isArray(cause) &&
	cause.every(
		(one) => typeof one === 'object' && one !== null && 'code' in one,
	);

/**
 * Composes the config's subgraphs once more, reading the files of `files`
 * (the subgraph's name and the path of its SDL) and asking every other
 * subgraph for its SDL. A refusal is a result, never a throw: the composition
 * errors keep their file and line, any other refusal is one error that says why.
 * Aborting `reads` cancels the pending SDL reads, and the promise then rejects with the abort's reason.
 */
export async function composeAgain(
	config: RouterConfig,
	files: ReadonlyMap<string, string>,
	reads?: AbortController,
): Promise<Composed> {
	try {
		const sdl = await composeAtStart(
			config,
			signerOf(config.keys, config.signing),
			reads,
			files,
		);
		return { ok: true, sdl };
	} catch (error) {
		if (!(error instanceof GraxiaConfigError)) throw error;
		const text = error.message;
		const errors = isComposition(error.cause)
			? error.cause.map(fileLine)
			: [{ code: 'SUBGRAPH_SDL', message: text, fix: UNREADABLE_FIX }];
		return { ok: false, errors, text };
	}
}
