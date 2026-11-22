import { GraxiaConfigError } from '@softistx/graxia';
import { parseArgs, UsageError } from './args';
import { checkCommand, composeCommand } from './commands';
import { devCommand } from './dev';
import { HELP } from './help';
import { CliFailure, EXIT, type Io } from './io';
import { startCommand } from './start';
import { versionOf } from './version';

/** Runs the CLI on `argv` (without the runtime and the script) and returns its exit code. */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
	try {
		const parsed = parseArgs(argv);
		switch (parsed.command) {
			case 'help':
				io.out(HELP.trimEnd());
				return EXIT.ok;
			case 'version':
				io.out(versionOf());
				return EXIT.ok;
			case 'start':
				return await startCommand(parsed, io);
			case 'dev':
				return await devCommand(parsed, io);
			case 'compose':
				return await composeCommand(parsed, io);
			case 'check':
				return await checkCommand(parsed, io);
		}
	} catch (error) {
		if (error instanceof UsageError) {
			io.err(`graxia-router: ${error.message}`);
			return EXIT.usage;
		}
		if (error instanceof CliFailure) {
			io.err(error.message);
			return error.code;
		}
		// A `GraxiaConfigError` is a config the router refuses, whether the schema or `createRouter` says so: an input error.
		if (error instanceof GraxiaConfigError) {
			io.err(error.message);
			return EXIT.usage;
		}
		io.err(
			`graxia-router: ${error instanceof Error ? error.message : String(error)}`,
		);
		return EXIT.failed;
	}
}
