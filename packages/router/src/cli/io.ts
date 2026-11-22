/** Where the CLI writes: the process by default, a buffer in a test. */
export interface Io {
	out(text: string): void;
	err(text: string): void;
}

export const processIo: Io = {
	out: (text) => {
		process.stdout.write(`${text}\n`);
	},
	err: (text) => {
		process.stderr.write(`${text}\n`);
	},
};

/** 0 ok, 1 a check or the composition failed, 2 a usage or config error. */
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

/** A failure the CLI reports with a given exit code. */
export class CliFailure extends Error {
	override readonly name = 'CliFailure';
	constructor(
		message: string,
		readonly code: number,
	) {
		super(message);
	}
}
