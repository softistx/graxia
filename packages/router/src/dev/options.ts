/** A subgraph that `graxia-router dev` starts as a process. */
export interface DevCommand {
	/** The command and its arguments, run as given with no shell: `['bun', 'run', 'src/server.ts']`. */
	cmd: readonly string[];
	/** The working directory of the process: the one of `graxia-router dev` by default. */
	cwd?: string;
	/** Variables added to the environment of the process. `PORT` is the port of the subgraph's url unless this sets it. */
	env?: Readonly<Record<string, string>>;
	/** How long the subgraph's url has to start answering, in milliseconds: 30 000 by default. */
	readyTimeoutMs?: number;
}

/** The `dev` block of the config: what `graxia-router dev` runs and watches. `start` ignores it. */
export interface DevConfig {
	/** The SDL file of a subgraph, by name: composed from the file, watched, and named in composition errors. */
	sdl?: Readonly<Record<string, string>>;
	/** Other files or directories that recompose the supergraph when they change (the modules' schema files); `false` turns every watcher off. */
	watch?: false | readonly string[];
	/** The quiet time after the last change before the supergraph is composed again, in milliseconds: 150 by default. */
	debounceMs?: number;
	/** The path of the dev event stream, `/__graxia/dev/events` by default; `false` turns the stream off. */
	events?: false | string;
	/** The subgraphs `dev` starts as processes, by name: each needs a `subgraphs` entry with a `url`. */
	commands?: Readonly<Record<string, DevCommand>>;
}

/** The path of the dev event stream when `dev.events` does not set one. */
export const DEFAULT_EVENTS_PATH = '/__graxia/dev/events';

/** The quiet time before a recomposition when `dev.debounceMs` does not set one: 150 milliseconds. */
export const DEFAULT_DEV_DEBOUNCE_MS = 150;

/** How long a started subgraph has to answer when `readyTimeoutMs` does not set one: 30 seconds. */
export const DEFAULT_READY_TIMEOUT_MS = 30_000;

/** How long a stopped subgraph has to exit after `SIGTERM` before it is killed: 5 seconds. */
export const STOP_GRACE_MS = 5000;
