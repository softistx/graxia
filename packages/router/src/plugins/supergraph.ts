import type { GraxiaPlugin } from '@softistx/graxia';
import type { PhaseHooks } from './engine';
import type { OnSupergraphPayload } from './types';

/**
 * The `onSupergraph` hooks as internal plugins of the generation that serves
 * `payload`: each hook is the `setup` of a plugin that carries its plugin's
 * name. Core therefore awaits them after every `setup` of the host, holds
 * the requests until they are done (`ready`), and names the plugin of a
 * hook that throws in a `GraxiaPluginError`, as for a failed `setup`.
 */
export function supergraphPlugins(
	hooks: PhaseHooks['onSupergraph'],
	payload: OnSupergraphPayload,
): GraxiaPlugin[] {
	return hooks.map((hook) => ({
		name: hook.plugin,
		async setup() {
			try {
				await hook.run(payload);
			} catch (cause) {
				const reason = cause instanceof Error ? cause.message : String(cause);
				throw new Error(`its onSupergraph hook threw: ${reason}`, { cause });
			}
		},
	}));
}
