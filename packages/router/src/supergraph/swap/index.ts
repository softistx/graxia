import { activate } from '../active';
import { poll } from '../poll';
import { watchFile } from '../watch';
import { close } from './close';
import { reload, reloadQuietly } from './reload';
import { attachSockets, serveOf, upgradeOf, websocketOf } from './serve';
import {
	createState,
	type Swap,
	type SwapParts,
	type SwapState,
} from './state';

export type { ReloadResult, Swap, SwapParts } from './state';

/** Starts the watcher or the poller of the source. A file is read once more at once: a change made while the router started is not missed. */
function watch<HostCtx extends object>(state: SwapState<HostCtx>): void {
	const { schedule } = state.parts.source ?? {};
	if (!schedule || state.stop || state.closed) return;
	const again = () => void reloadQuietly(state);
	if (schedule.kind === 'poll') {
		state.stop = poll(schedule.everyMs, () => reloadQuietly(state));
		return;
	}
	state.stop = watchFile(
		schedule.path,
		schedule.debounceMs,
		again,
		state.parts.report,
	);
	again();
}

/** Creates the swap of one router. */
export function createSwap<HostCtx extends object>(
	parts: SwapParts<HostCtx>,
): Swap<HostCtx> {
	const state = createState(parts);
	const upgrade = upgradeOf(state);
	return {
		get active() {
			return state.active;
		},
		adopt(generation) {
			state.active = activate(generation);
			attachSockets(state);
			return state.active;
		},
		watch: () => watch(state),
		reload: () => reload(state),
		get websocket() {
			return websocketOf(state);
		},
		upgrade,
		serve: serveOf(state, upgrade),
		close: (options) => close(state, options),
	};
}
