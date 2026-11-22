import { createGraxia, type GraxiaPlugin } from '@softistx/graxia';
import type { subgraphAuth } from '@softistx/graxia-federation';
import type { GraphQLSchema } from 'graphql';
import type { SubgraphCall } from './fixtures.test-util';
import {
	initialState,
	type Knobs,
	productsSchema,
	reviewsSchema,
	usersSchema,
} from './subgraphs.test-util';

/** An app of the fixture: a graxia instance whose requests are recorded. */
export interface RecordedApp {
	fetch(request: Request): Promise<Response>;
	dispose(): Promise<void>;
}

/** The three fixture subgraphs as apps of this process: nothing listens on a port. */
export interface InProcessFixture {
	readonly users: RecordedApp;
	readonly products: RecordedApp;
	readonly reviews: RecordedApp;
	/** Every request an app received, in arrival order. */
	readonly calls: SubgraphCall[];
	/** The url of each request, in arrival order. */
	readonly urls: string[];
	readonly log: string[];
	/** The abort signal of every request an app received, in arrival order. */
	readonly signals: AbortSignal[];
	readonly knobs: Knobs;
	reset(): void;
	dispose(): Promise<void>;
}

/** What a test changes about the fixture's apps. */
export interface AppOptions {
	/** The `subgraphAuth` plugin of an app, by subgraph name. */
	auth?: Readonly<Record<string, ReturnType<typeof subgraphAuth>>>;
	/** More plugins of an app, by subgraph name, after its `auth`. */
	plugins?: Readonly<Record<string, readonly GraxiaPlugin[]>>;
	/** The `path` of every app; `/graphql` by default. */
	path?: string;
}

/** Builds the three subgraphs as graxia instances that record what they receive. */
export function inProcessFixture(options: AppOptions = {}): InProcessFixture {
	const calls: SubgraphCall[] = [];
	const urls: string[] = [];
	const log: string[] = [];
	const signals: AbortSignal[] = [];
	const knobs: Knobs = { renameDelayMs: 0, slowMs: 0, nameDelayMs: 0 };
	const state = initialState();
	const app = (name: string, schema: GraphQLSchema): RecordedApp => {
		const auth = options.auth?.[name];
		const graxia = createGraxia({
			schema,
			onUnexpected: false,
			...(options.path === undefined ? {} : { path: options.path }),
			plugins: [...(auth ? [auth] : []), ...(options.plugins?.[name] ?? [])],
		});
		return {
			async fetch(request) {
				const body = (await request.clone().json()) as {
					query: string;
					variables?: Record<string, unknown>;
				};
				urls.push(request.url);
				signals.push(request.signal);
				calls.push({
					subgraph: name,
					query: body.query,
					variables: body.variables,
					headers: request.headers,
				});
				return graxia.fetch(request);
			},
			dispose: () => graxia.dispose({ timeout: 100 }),
		};
	};
	const users = app('users', usersSchema(state, knobs, log));
	const products = app('products', productsSchema(state, log));
	const reviews = app('reviews', reviewsSchema());
	return {
		users,
		products,
		reviews,
		calls,
		urls,
		log,
		signals,
		knobs,
		reset() {
			calls.length = 0;
			urls.length = 0;
			log.length = 0;
			signals.length = 0;
			Object.assign(knobs, { renameDelayMs: 0, slowMs: 0, nameDelayMs: 0 });
			Object.assign(state, initialState());
		},
		async dispose() {
			await Promise.all([
				users.dispose(),
				products.dispose(),
				reviews.dispose(),
			]);
		},
	};
}

/**
 * Makes every socket a test could open a failure: `fetch` and `Bun.serve`
 * throw until the returned function is called.
 */
export function forbidSockets(): () => void {
	const { fetch } = globalThis;
	const { serve } = Bun;
	const refuse = (what: string) => () => {
		throw new Error(`An in-process router opened a socket: ${what}.`);
	};
	globalThis.fetch = refuse('fetch') as unknown as typeof fetch;
	Bun.serve = refuse('Bun.serve') as unknown as typeof serve;
	return () => {
		globalThis.fetch = fetch;
		Bun.serve = serve;
	};
}
