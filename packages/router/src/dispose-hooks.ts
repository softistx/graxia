/** Where a router records the teardowns of what is built on it (`routerMcp`): `(teardown) => unregister`. Internal, like `ACTIVE_GENERATION`. */
export const ON_DISPOSE = Symbol.for('graxia.router.onDispose');

export type Teardown = () => void | Promise<void>;

/** What a router keeps: the teardowns to run once, before it closes its own generations. */
export interface DisposeHooks {
	readonly add: (teardown: Teardown) => () => void;
	/** Runs every teardown (each once), then rethrows the first error. */
	readonly run: () => Promise<void>;
}

export function disposeHooks(): DisposeHooks {
	const teardowns = new Set<Teardown>();
	return {
		add(teardown) {
			teardowns.add(teardown);
			return () => void teardowns.delete(teardown);
		},
		async run() {
			const running = [...teardowns];
			teardowns.clear();
			const settled = await Promise.allSettled(
				running.map(async (teardown) => teardown()),
			);
			const failed = settled.find((result) => result.status === 'rejected');
			if (failed) throw failed.reason;
		},
	};
}

/** Registers `teardown` on `router` when it records them; a stand-in router without the hook is left alone. */
export function onRouterDispose(
	router: object,
	teardown: Teardown,
): () => void {
	const add = (router as { [ON_DISPOSE]?: DisposeHooks['add'] })[ON_DISPOSE];
	return add ? add(teardown) : () => {};
}
