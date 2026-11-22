import { z } from 'zod';
import { isRecord, MAX_TIMER_MS } from '../internal';
import { shown } from '../resolve';
import { byShape, count, must, shape, text, whole } from './kit';

const CMD = must<string[]>(
	(value) =>
		Array.isArray(value) &&
		value.length > 0 &&
		value.every((part) => typeof part === 'string' && part !== ''),
	'a non-empty array of strings, the command and its arguments, such as ["bun", "run", "src/server.ts"]',
);

const ENV = must<Record<string, string>>(
	(value) =>
		isRecord(value) && Object.values(value).every((v) => typeof v === 'string'),
	'an object of variable names and string values, such as { LOG_LEVEL: "debug" }',
);

const COMMAND = shape(
	{
		cmd: CMD,
		cwd: text('"./products"').optional(),
		env: ENV.optional(),
		readyTimeoutMs: whole(1, MAX_TIMER_MS, '30000').optional(),
	},
	'{ cmd: ["bun", "run", "src/server.ts"] }',
);

const WATCH = byShape((value) =>
	value === false
		? z.literal(false)
		: Array.isArray(value)
			? z.array(text('"./schema"'))
			: 'must be false or an array of files and directories to watch, such as ["./products/schema"].',
);

const EVENTS = byShape((value) =>
	value === false
		? z.literal(false)
		: typeof value === 'string' && /^\/[\w\-./~]*$/.test(value)
			? z.string()
			: `must be false or a path that starts with "/", such as "/__graxia/dev/events"; got ${shown(value)}.`,
);

const byName = <T extends z.ZodType>(value: T, example: string) =>
	z.record(text('"products"'), value, {
		error: (issue) =>
			`must be an object by subgraph name, such as ${example}; got ${typeof issue.input}.`,
	});

/** `dev`: what `graxia-router dev` starts and watches. */
export const DEV = shape(
	{
		sdl: byName(
			text('"./products/schema.graphql"'),
			'{ products: "./products/schema.graphql" }',
		).optional(),
		watch: WATCH.optional(),
		debounceMs: count(0, '150').optional(),
		events: EVENTS.optional(),
		commands: byName(
			COMMAND,
			'{ products: { cmd: ["bun", "run", "src/server.ts"] } }',
		).optional(),
	},
	'{ debounceMs: 150, events: "/__graxia/dev/events" }',
);

interface WithDev {
	dev?: { sdl?: object; commands?: object; events?: unknown };
	path?: string;
	health?: unknown;
	subgraphs?: Record<string, unknown>;
}

/** The checks across `dev` and `subgraphs`: each name in `dev.sdl` and `dev.commands` is a subgraph, and a command has a url to wait for. */
export function checkDev(config: WithDev, ctx: z.RefinementCtx): void {
	const { dev, subgraphs } = config;
	if (dev === undefined) return;
	checkEventsPath(config, ctx);
	if (subgraphs === undefined) {
		if (dev.sdl !== undefined || dev.commands !== undefined)
			ctx.addIssue({
				code: 'custom',
				path: ['dev'],
				message:
					'needs subgraphs: dev.sdl and dev.commands name subgraphs, such as subgraphs: { products: { url: "http://localhost:4001/graphql" } }.',
			});
		return;
	}
	const known = Object.keys(subgraphs).join(', ');
	for (const key of ['sdl', 'commands'] as const)
		for (const name of Object.keys(dev[key] ?? {})) {
			const entry = subgraphs[name];
			const path = ['dev', key, name];
			if (entry === undefined)
				ctx.addIssue({
					code: 'custom',
					path,
					message: `names a subgraph the config does not have. Its subgraphs are: ${known}. Fix: use one of them, or add subgraphs.${name}.`,
				});
			else if (key === 'commands' && !(isRecord(entry) && 'url' in entry))
				ctx.addIssue({
					code: 'custom',
					path,
					message: `needs a url on subgraphs.${name}: dev waits for that url to answer. Fix: give subgraphs.${name} a url, such as { url: "http://localhost:4001/graphql" }.`,
				});
		}
}

/** Paths the router answers: its endpoint and its health probes (the CLI's defaults when `health` is not an object). */
function takenPaths(config: WithDev): Map<string, string> {
	const health = isRecord(config.health) ? config.health : {};
	const taken = new Map<string, string>([
		[config.path ?? '/graphql', 'the router endpoint (path)'],
		[
			String(health['livePath'] ?? '/healthz'),
			'the liveness probe (health.livePath)',
		],
		[
			String(health['readyPath'] ?? '/readyz'),
			'the readiness probe (health.readyPath)',
		],
	]);
	return taken;
}

/** The event stream must not shadow a path the router serves. */
function checkEventsPath(config: WithDev, ctx: z.RefinementCtx): void {
	const events = config.dev?.events;
	if (typeof events !== 'string') return;
	const clash = takenPaths(config).get(events);
	if (clash !== undefined)
		ctx.addIssue({
			code: 'custom',
			path: ['dev', 'events'],
			message: `is ${events}, which is ${clash}. Fix: use another path, such as "/__graxia/dev/events", or false to serve no stream.`,
		});
}
