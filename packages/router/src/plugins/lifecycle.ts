import {
	type GraxiaPlugin,
	type SetupApi,
	sortByEnforce,
} from '@softistx/graxia';

type AnyPlugin = GraxiaPlugin<any, any>;

/** The plugins of a router across the supergraphs it serves. */
export interface PluginLifecycle {
	/**
	 * The plugin list of the next generation, in the order given. The first
	 * generation runs each `setup`; the later ones get the same plugins without
	 * it. No generation runs `onDispose`: {@link PluginLifecycle.dispose} does.
	 */
	next(): AnyPlugin[];
	/**
	 * Runs each plugin's `onDispose` once, in reverse plugin order, for the
	 * plugins whose `setup` completed, every one even when an earlier one
	 * throws; the first error is rethrown. Later calls return the same promise.
	 */
	dispose(): Promise<void>;
}

/**
 * A view of `plugin` for one generation: its hooks, bound to it, with
 * `setup` replaced and `onDispose` removed. The plugin itself is not touched:
 * what it keeps on `this` is shared by every generation.
 */
function viewOf(plugin: AnyPlugin, setup: AnyPlugin['setup']): AnyPlugin {
	// Over an empty target: a frozen plugin would hold a proxy of itself to its own values.
	return new Proxy({} as AnyPlugin, {
		get(_view, key) {
			if (key === 'setup') return setup;
			if (key === 'onDispose') return undefined;
			const value: unknown = Reflect.get(plugin, key, plugin);
			return typeof value === 'function' ? value.bind(plugin) : value;
		},
		has: (_view, key) =>
			key === 'onDispose'
				? false
				: key === 'setup'
					? setup !== undefined
					: Reflect.has(plugin, key),
	});
}

/**
 * Makes `setup` run once and `onDispose` run once for a router that builds a
 * graxia instance per supergraph: core would run both per instance.
 */
export function createPluginLifecycle(
	plugins: readonly AnyPlugin[],
): PluginLifecycle {
	/** The plugins whose `setup` completed (a plugin without `setup` counts), as core counts them. */
	const ready = new Set<AnyPlugin>();
	let started = false;
	let disposed: Promise<void> | undefined;
	return {
		next() {
			const first = !started;
			started = true;
			return plugins.map((plugin) =>
				viewOf(
					plugin,
					first
						? async (api: SetupApi) => {
								await plugin.setup?.(api);
								ready.add(plugin);
							}
						: undefined,
				),
			);
		},
		dispose() {
			disposed ??= (async () => {
				const ordered = sortByEnforce(plugins);
				let first: unknown;
				let failed = false;
				for (let i = ordered.length - 1; i >= 0; i--) {
					const plugin = ordered[i];
					if (!plugin || !ready.has(plugin)) continue;
					try {
						await plugin.onDispose?.();
					} catch (error) {
						if (!failed) first = error;
						failed = true;
					}
				}
				if (failed) throw first;
			})();
			return disposed;
		},
	};
}
