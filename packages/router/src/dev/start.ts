import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CliFailure, EXIT, type Io } from '../cli/io';
import type { RouterConfig } from '../config/define';
import { createRouter } from '../create-router';
import { supergraphId } from '../generation';
import { composeAgain } from './compose';
import { createDevEvents } from './events';
import { createLoop } from './loop';
import { DEFAULT_DEV_DEBOUNCE_MS, DEFAULT_EVENTS_PATH } from './options';
import { serveDev } from './serve';
import { startCommands } from './spawn';
import { watchPaths } from './watch';

/** A running `graxia-router dev`. */
export interface Dev {
	/** Where the router listens. */
	readonly url: string;
	/** The path of the event stream; `undefined` when `dev.events` is `false`. */
	readonly eventsPath: string | undefined;
	/** Composes the subgraphs again now, as a change to a watched file does after its debounce; resolves when the run is done. */
	recompose(): Promise<void>;
	/** Stops the watchers, the stream, the router and the subgraph processes, in that order. */
	stop(): Promise<void>;
}

const NEEDS_SUBGRAPHS =
	'dev needs the subgraphs option: it composes them and watches their SDL. Add subgraphs: { name: { url } } to the config.';

/** The urls of the subgraphs that have one, by name. */
function urlsOf(config: RouterConfig): Record<string, string> {
	const urls: Record<string, string> = {};
	for (const [name, entry] of Object.entries(config.subgraphs ?? {}))
		if ('url' in entry && typeof entry.url === 'string') urls[name] = entry.url;
	return urls;
}

type Undo = (() => void | Promise<void>)[];

/** Writes the first supergraph to a temporary file and serves it from a router, which `undo` disposes of. */
async function bootRouter(
	options: Omit<RouterConfig, 'dev' | 'server'>,
	sdl: string,
	undo: Undo,
) {
	const folder = await mkdtemp(join(tmpdir(), 'graxia-router-dev-'));
	undo.push(() => rm(folder, { recursive: true, force: true }));
	const file = join(folder, 'supergraph.graphql');
	await Bun.write(file, sdl);
	const router = createRouter({
		...options,
		// The query plan extension: on in dev unless the config says false (it needs `maskErrors: false`, which dev also defaults to).
		explain: options.explain ?? true,
		// Development reads what a subgraph answered, and `explain` needs it: unmasked unless the config says `maskErrors`.
		maskErrors: options.maskErrors ?? false,
		supergraph: { file, watch: false },
		onUnexpected: options.onUnexpected ?? false,
	});
	undo.push(() => router.dispose());
	await router.ready.catch((error: unknown) => {
		throw new CliFailure(
			error instanceof Error ? error.message : String(error),
			EXIT.failed,
		);
	});
	return { router, file };
}

/** Watches `paths`; the stop function of the watchers. */
function watching(
	paths: readonly string[],
	debounceMs: number | undefined,
	loop: { recompose(): Promise<void> },
	io: Io,
): () => void {
	return watchPaths(
		paths,
		debounceMs ?? DEFAULT_DEV_DEBOUNCE_MS,
		() => void loop.recompose(),
		(error) =>
			io.err(
				`graxia-router dev: a watcher failed: ${error instanceof Error ? error.message : String(error)}. Restart dev to watch again.`,
			),
	);
}

const LOOPBACK = '127.0.0.1';
const isLoopback = (hostname: string | undefined) =>
	hostname === undefined ||
	hostname === 'localhost' ||
	hostname === '::1' ||
	hostname.startsWith('127.');

interface WireParts {
	config: RouterConfig;
	files: ReadonlyMap<string, string>;
	dev: NonNullable<RouterConfig['dev']>;
	io: Io;
	router: Awaited<ReturnType<typeof bootRouter>>['router'];
	file: string;
	first: string;
}

/** The event stream, the recompose loop and the watchers over a running router; each one's stop goes in `undo`. */
function wire(parts: WireParts, undo: Undo) {
	const { config, files, dev, io, router, file } = parts;
	const events =
		dev.events === false
			? undefined
			: createDevEvents(dev.events ?? DEFAULT_EVENTS_PATH);
	events?.start(router.supergraph.id);
	undo.push(() => events?.close());
	let serving = parts.first;
	const loop = createLoop(
		{
			compose: (reads) => composeAgain(config, files, reads),
			apply: async (sdl) => {
				await Bun.write(file, sdl);
				try {
					await router.reload();
				} catch (error) {
					// The router refused it: put the file back, so that the next reload reads what serves.
					await Bun.write(file, serving);
					throw error;
				}
				serving = sdl;
				return supergraphId(sdl);
			},
			events,
			io,
		},
		{ sdl: parts.first, id: router.supergraph.id },
	);
	// Before the router is disposed of and its folder removed: a recomposition in flight ends first.
	undo.push(() => loop.close());
	const paths =
		dev.watch === false ? [] : [...files.values(), ...(dev.watch ?? [])];
	if (paths.length > 0) {
		undo.push(watching(paths, dev.debounceMs, loop, io));
		io.out(`graxia-router dev: watching ${paths.length} path(s).`);
	}
	return { events, loop };
}

/**
 * Starts `graxia-router dev` on a config: the subgraph commands, the first
 * composition, the router with its event stream, and the watchers. Stops
 * everything it started when any step fails or `cancelled` aborts, then
 * throws a `CliFailure`.
 */
export async function startDev(
	config: RouterConfig,
	where: { port: number; hostname?: string | undefined },
	io: Io,
	cancelled: AbortSignal,
): Promise<Dev> {
	if (config.subgraphs === undefined)
		throw new CliFailure(`router config: ${NEEDS_SUBGRAPHS}`, EXIT.usage);
	const { dev = {}, server: _server, ...options } = config;
	const files = new Map(
		Object.entries(dev.sdl ?? {}).map(([name, path]) => [name, resolve(path)]),
	);
	const undo: Undo = [];
	const unwind = async () => {
		for (const step of undo.reverse())
			await Promise.resolve(step()).catch(() => {});
	};
	try {
		const commands = await startCommands(
			dev.commands ?? {},
			urlsOf(config),
			io,
			cancelled,
		);
		undo.push(() => commands.stop());
		cancelled.throwIfAborted();
		const first = await composeAgain(config, files);
		if (!first.ok)
			throw new CliFailure(
				`${first.text}\n\ngraxia-router dev: the first composition failed, so there is no supergraph to serve. Fix the error and run dev again.`,
				EXIT.failed,
			);
		const { router, file } = await bootRouter(options, first.sdl, undo);
		cancelled.throwIfAborted();
		const parts = { config, files, dev, io, router, file, first: first.sdl };
		const { events, loop } = wire(parts, undo);
		const server = serveDev(router, events, config.explain !== false, {
			port: where.port,
			hostname: where.hostname ?? LOOPBACK,
		});
		undo.push(() => server.stop(true));
		if (events && !isLoopback(where.hostname))
			io.err(
				`graxia-router dev: the event stream at ${events.path} is open on ${where.hostname}; it carries file paths and has no authentication. Fix: leave server.hostname unset (it defaults to ${LOOPBACK}), or set dev.events to false.`,
			);
		return {
			url: server.url.href,
			eventsPath: events?.path,
			recompose: () => loop.recompose(),
			stop: unwind,
		};
	} catch (error) {
		await unwind();
		throw error;
	}
}
