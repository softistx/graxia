import { readFile } from 'node:fs/promises';
import { GraxiaConfigError } from '@softistx/graxia';
import { loadRouterConfig } from '../config/load';
import { createRouter } from '../create-router';
import type { Parsed } from './args';
import { changesOf, composeConfig } from './compose';
import { CliFailure, EXIT, type Io } from './io';

/** `compose`: prints the SDL, or writes it to `--out`; with `--check`, exits 1 on a breaking change. */
export async function composeCommand(parsed: Parsed, io: Io): Promise<number> {
	const config = await loadRouterConfig(parsed.config);
	const sdl = await composeConfig(config);
	if (parsed.out === undefined) io.out(sdl);
	else {
		await Bun.write(parsed.out, sdl.endsWith('\n') ? sdl : `${sdl}\n`);
		io.err(`supergraph written to ${parsed.out}`);
	}
	if (parsed.check === undefined) return EXIT.ok;
	const previous = await readFile(parsed.check, 'utf8').catch(() => {
		throw new CliFailure(
			`compose --check: cannot read ${parsed.check}. Pass the path of the previous supergraph SDL.`,
			EXIT.usage,
		);
	});
	const { lines, breaking } = changesOf(previous, sdl);
	for (const line of lines) io.err(line);
	if (breaking) {
		io.err('compose --check: the supergraph has breaking changes.');
		return EXIT.failed;
	}
	io.err(`compose --check: no breaking change (${lines.length} change(s)).`);
	return EXIT.ok;
}

/** `check`: validates the config and builds the router without serving it. */
export async function checkCommand(parsed: Parsed, io: Io): Promise<number> {
	const {
		server: _server,
		dev: _dev,
		...options
	} = await loadRouterConfig(parsed.config);
	const router = createRouter({ ...options, onUnexpected: false });
	try {
		await router.ready;
	} catch (error) {
		// `createRouter` accepted the config; a supergraph that does not compose or load is a failed check.
		if (error instanceof GraxiaConfigError)
			throw new CliFailure(error.message, EXIT.failed);
		throw error;
	} finally {
		await router.dispose();
	}
	io.out('config ok, supergraph composed.');
	return EXIT.ok;
}
