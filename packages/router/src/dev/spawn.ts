import { CliFailure, EXIT, type Io } from '../cli/io';
import {
	DEFAULT_READY_TIMEOUT_MS,
	type DevCommand,
	STOP_GRACE_MS,
} from './options';

/** The subgraphs `dev` started. */
export interface Commands {
	/** Stops every process: `SIGTERM`, then `SIGKILL` after {@link STOP_GRACE_MS} for one that ignores it. Resolves once they are gone. */
	stop(): Promise<void>;
}

type Child = Bun.Subprocess<'ignore', 'pipe', 'pipe'>;

/** Every subgraph process alive now, so that a forced exit can kill them all. */
const live = new Set<Child>();

/** Kills every subgraph process `dev` started, at once and without waiting: for a forced exit that skips the orderly stop. */
export function killLiveChildren(): void {
	for (const child of live) child.kill('SIGKILL');
	live.clear();
}

const PROBE = JSON.stringify({ query: '{ __typename }' });

/** Writes each line of `stream` to `write`, prefixed with the subgraph's name. */
async function prefixed(
	stream: ReadableStream<Uint8Array>,
	name: string,
	write: (text: string) => void,
): Promise<void> {
	const decoder = new TextDecoder();
	let rest = '';
	for await (const chunk of stream) {
		rest += decoder.decode(chunk, { stream: true });
		const lines = rest.split('\n');
		rest = lines.pop() ?? '';
		for (const line of lines) write(`[${name}] ${line}`);
	}
	rest += decoder.decode();
	if (rest !== '') write(`[${name}] ${rest}`);
}

/** The environment of a subgraph: ours, `PORT` from its url, then the config's. */
function envOf(url: string, command: DevCommand): Record<string, string> {
	const { port } = new URL(url);
	return {
		...(process.env as Record<string, string>),
		...(port === '' ? {} : { PORT: port }),
		...command.env,
	};
}

function spawn(
	name: string,
	url: string,
	command: DevCommand,
	io: Io,
): { child: Child; piped: Promise<unknown> } {
	let child: Child;
	try {
		child = Bun.spawn([...command.cmd], {
			...(command.cwd === undefined ? {} : { cwd: command.cwd }),
			env: envOf(url, command),
			stdin: 'ignore',
			stdout: 'pipe',
			stderr: 'pipe',
		}) as Child;
	} catch (cause) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		throw new CliFailure(
			`dev: the ${name} subgraph could not be started with ${JSON.stringify(command.cmd.join(' '))}: ${reason} Fix: check dev.commands.${name}.cmd and dev.commands.${name}.cwd.`,
			EXIT.failed,
		);
	}
	live.add(child);
	void child.exited.then(() => live.delete(child));
	const piped = Promise.all([
		prefixed(child.stdout, name, io.out),
		prefixed(child.stderr, name, io.err),
	]).catch(() => {});
	return { child, piped };
}

/** Resolves once `url` answers anything over HTTP; rejects when the process exits first, the time runs out, or `cancelled` aborts. */
async function untilAnswering(
	name: string,
	url: string,
	child: Child,
	timeoutMs: number,
	cancelled: AbortSignal,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		cancelled.throwIfAborted();
		if (child.exitCode !== null || child.signalCode !== null)
			throw new CliFailure(
				`dev: the ${name} subgraph exited with ${child.signalCode ?? `code ${child.exitCode}`} before ${url} answered. Fix: run its command alone to see why (its output is printed above), and check that it listens on the port of subgraphs.${name}.url.`,
				EXIT.failed,
			);
		try {
			await fetch(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: PROBE,
				signal: AbortSignal.any([cancelled, AbortSignal.timeout(2000)]),
			});
			return;
		} catch {
			// Not listening yet.
		}
		if (Date.now() > deadline)
			throw new CliFailure(
				`dev: the ${name} subgraph did not answer at ${url} within ${timeoutMs} ms. Fix: check that its command listens on that url (PORT is set to the url's port), or raise dev.commands.${name}.readyTimeoutMs.`,
				EXIT.failed,
			);
		await Bun.sleep(100);
	}
}

async function stopChild(child: Child): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	child.kill('SIGTERM');
	const grace = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
	try {
		await child.exited;
	} finally {
		clearTimeout(grace);
	}
}

/**
 * Starts each command, prints its output prefixed with `[name]`, and resolves
 * once every subgraph's url answers. Any failure (a command that cannot
 * start, exits or does not answer in time, or `cancelled` aborting) stops the
 * processes already started, then rejects with a `CliFailure`.
 */
export async function startCommands(
	commands: Readonly<Record<string, DevCommand>>,
	urls: Readonly<Record<string, string>>,
	io: Io,
	cancelled: AbortSignal,
): Promise<Commands> {
	const started: { child: Child; piped: Promise<unknown> }[] = [];
	const failed = new AbortController();
	const giveUp = AbortSignal.any([cancelled, failed.signal]);
	let stopping = false;
	const running: Commands = {
		async stop() {
			stopping = true;
			await Promise.all(started.map(({ child }) => stopChild(child)));
			await Promise.all(started.map(({ piped }) => piped));
		},
	};
	try {
		const waits: Promise<void>[] = [];
		for (const [name, command] of Object.entries(commands)) {
			const url = urls[name] as string;
			const one = spawn(name, url, command, io);
			started.push(one);
			void one.child.exited.then((code) => {
				if (!stopping)
					io.err(
						`[${name}] exited with code ${code}. The router keeps running; fix it and restart graxia-router dev.`,
					);
			});
			waits.push(
				untilAnswering(
					name,
					url,
					one.child,
					command.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
					giveUp,
				),
			);
		}
		await Promise.all(waits);
	} catch (error) {
		failed.abort();
		await running.stop();
		throw error;
	}
	return running;
}
