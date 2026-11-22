import { GraxiaConfigError } from '@softistx/graxia';
import { supergraphId } from '../../generation';
import { activate } from '../active';
import { retire } from './retire';
import {
	DISPOSED_WHILE_RELOADING,
	disposedWhileReloading,
	NO_SOURCE,
	type ReloadResult,
	type SwapState,
} from './state';

/** Reads the source and swaps in its supergraph when it is not the one served. */
async function run<HostCtx extends object>(
	state: SwapState<HostCtx>,
): Promise<ReloadResult> {
	if (state.closed) throw disposedWhileReloading();
	const { source } = state.parts;
	if (!source) throw new GraxiaConfigError(NO_SOURCE);
	const serving = state.active;
	if (!serving) throw state.parts.notStarted('reload');
	const read = await source.read(state.reads.signal);
	const { generation } = serving;
	if (!read) return { id: generation.id, changed: false };
	const id = supergraphId(read.sdl);
	if (id === generation.id) {
		read.confirm();
		return { id, changed: false };
	}
	const next = state.parts.build(read.sdl, generation.info);
	try {
		await next.graxia.ready;
	} catch (error) {
		void next.graxia.dispose({ timeout: 0 }).catch(() => {});
		throw error;
	}
	if (state.closed) {
		void next.graxia.dispose({ timeout: 0 }).catch(() => {});
		throw new GraxiaConfigError(DISPOSED_WHILE_RELOADING);
	}
	// One synchronous step: a request meets the old generation or the new one, never none.
	state.active = activate(next);
	read.confirm();
	retire(state, serving);
	return { id, changed: true };
}

/** One reload at a time, in the order asked; a success forgets the failure reported before it. */
export function reload<HostCtx extends object>(
	state: SwapState<HostCtx>,
): Promise<ReloadResult> {
	const next = () => run(state);
	const result = state.last.then(next, next).then((done) => {
		state.reported = undefined;
		return done;
	});
	state.last = result.catch(() => {});
	return result;
}

/** A reload nobody waits for: a failure is reported once, until it changes or a reload succeeds. */
export async function reloadQuietly<HostCtx extends object>(
	state: SwapState<HostCtx>,
): Promise<void> {
	try {
		await reload(state);
	} catch (error) {
		if (state.closed) return;
		const key = error instanceof Error ? error.message : String(error);
		if (key === state.reported) return;
		state.reported = key;
		state.parts.report(error);
	}
}
