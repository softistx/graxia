/** What the command line asks for, once read. */
export interface Parsed {
	readonly command: 'start' | 'dev' | 'compose' | 'check' | 'help' | 'version';
	readonly config?: string;
	readonly out?: string;
	readonly check?: string;
}

/** A command line that cannot be understood: exit code 2. */
export class UsageError extends Error {
	override readonly name = 'UsageError';
}

const COMMANDS = ['start', 'dev', 'compose', 'check'] as const;

const FLAGS: Record<string, readonly string[]> = {
	start: ['--config'],
	dev: ['--config'],
	compose: ['--config', '--out', '--check'],
	check: ['--config'],
};

/** Reads `argv` (without the runtime and the script) into a command and its flags. */
export function parseArgs(argv: readonly string[]): Parsed {
	const [first, ...rest] = argv;
	if (
		first === undefined ||
		first === '--help' ||
		first === '-h' ||
		first === 'help'
	)
		return { command: 'help' };
	if (first === '--version' || first === '-v') return { command: 'version' };
	const command = COMMANDS.find((name) => name === first);
	if (!command)
		throw new UsageError(
			`unknown command "${first}". Commands are start, dev, compose and check; run graxia-router --help.`,
		);
	const allowed = FLAGS[command] ?? [];
	const values: Record<string, string> = {};
	for (let at = 0; at < rest.length; at++) {
		const arg = rest[at] as string;
		if (arg === '--help' || arg === '-h') return { command: 'help' };
		const [flag, inline] = arg.startsWith('--') ? arg.split(/=(.*)/s) : [arg];
		if (!flag || !allowed.includes(flag))
			throw new UsageError(
				`${command} does not take "${arg}". Its flags are ${allowed.join(', ')}.`,
			);
		const value = inline ?? rest[++at];
		if (value === undefined || value.startsWith('--'))
			throw new UsageError(`${flag} needs a value, such as ${flag} <path>.`);
		values[flag] = value;
	}
	return {
		command,
		...(values['--config'] === undefined ? {} : { config: values['--config'] }),
		...(values['--out'] === undefined ? {} : { out: values['--out'] }),
		...(values['--check'] === undefined ? {} : { check: values['--check'] }),
	};
}
