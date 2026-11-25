/** Where a router records the teardowns of what is built on it (`routerMcp`): `(teardown) => unregister`. Internal, like `ACTIVE_GENERATION`. */
export const ON_DISPOSE = Symbol.for('graxia.router.onDispose');

export type Teardown = () => void | Promise<void>;

/** What a router keeps: the teardowns to run once, before it closes its own generations. */
export interface DisposeHooks {
	readonly add: (teardown: Teardown) => () => void;
	/** Runs every teardown (each once), then rethrows the first error. A teardown added afterwards runs at once and its error goes to `onError`. */
	readonly run: () => Promise<void>;
}

/** `onError` hears the error of a teardown added after the dispose, which has no caller left to throw to. */
export function disposeHooks(
	onError: (error: unknown) => void = () => {},
): DisposeHooks {
	const teardowns = new Set<Teardown>();
	let ran = false;
	return {
		add(teardown) {
			if (ran) {
				// Built on a router already disposed of: stopped at once.
				void Promise.resolve().then(teardown).catch(onError);
				return () => {};
			}
			teardowns.add(teardown);
			return () => void teardowns.delete(teardown);
		},
		async run() {
			ran = true;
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
