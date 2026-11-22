import type { GraxiaPlugin } from '@softistx/graxia';
import { createRouter, type Router } from '../create-router';
import {
	forbidSockets,
	type InProcessFixture,
	inProcessFixture,
} from '../in-process.test-util';

/** What a spec of the router phases works with. */
export interface PhaseHarness {
	/** The three fixture subgraphs, as apps of this process. */
	readonly fx: InProcessFixture;
	/**
	 * A ready router over the fixture with these plugins. The calls its
	 * start-up made are forgotten: `fx.calls` holds only what the test sends.
	 */
	routerWith(
		plugins: readonly GraxiaPlugin<any, any>[],
		options?: Readonly<Record<string, unknown>>,
	): Promise<Router>;
	/** Disposes the fixture and allows sockets again. */
	stop(): Promise<void>;
}

/** Starts the in-process fixture for a spec file; any socket is a failure until `stop`. */
export function phaseHarness(): PhaseHarness {
	const allowSockets = forbidSockets();
	const fx = inProcessFixture();
	return {
		fx,
		async routerWith(plugins, options = {}) {
			const router = createRouter({
				subgraphs: {
					users: fx.users,
					products: fx.products,
					reviews: fx.reviews,
				},
				onUnexpected: false,
				// The specs read the details of subgraph errors.
				maskErrors: false,
				...options,
				plugins: plugins as never,
			} as never) as Router;
			await router.ready;
			fx.reset();
			return router;
		},
		async stop() {
			await fx.dispose();
			allowSockets();
		},
	};
}
