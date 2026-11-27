import type { UnexpectedInfo } from '@softistx/graxia';
import { createRouter } from './create-router';
import { type Fixture, serveRaw } from './fixtures.test-util';
import type { RouterOptions } from './options';

type Edge = Omit<RouterOptions, 'supergraph'>;

/** The helpers of the error specs, over one running fixture. */
export function errorHarness(fixture: () => Fixture) {
	const stops: (() => unknown)[] = [];
	/** A router over the fixture whose unexpected errors are collected, and its cleanup. */
	function routerWith(options: Edge = {}) {
		const unexpected: unknown[] = [];
		const infos: UnexpectedInfo[] = [];
		const router = createRouter({
			supergraph: fixture().supergraphSdl,
			onUnexpected: (error, info) => {
				unexpected.push(error);
				infos.push(info);
			},
			// The specs read the details of subgraph errors; masking is asked for.
			maskErrors: false,
			...options,
		});
		return {
			router,
			unexpected,
			infos,
			[Symbol.asyncDispose]: () => router.dispose(),
		};
	}

	/** Builds the router as a production process would, then restores `NODE_ENV`. */
	function inProduction(options: Edge = {}) {
		const before = process.env['NODE_ENV'];
		process.env['NODE_ENV'] = 'production';
		try {
			return routerWith({ introspection: true, maskErrors: true, ...options });
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
	}

	/** A users subgraph that answers every request with `respond`. */
	function brokenUsers(respond: () => Response) {
		const raw = serveRaw(respond);
		stops.push(raw.stop);
		return { subgraphs: { users: { url: raw.url } } } satisfies Edge;
	}

	return {
		routerWith,
		inProduction,
		brokenUsers,
		/** Stops what `brokenUsers` started. */
		async stop() {
			for (const stop of stops) await stop();
		},
	};
}
