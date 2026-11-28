import { expect, test } from 'bun:test';
import type { Generation } from '../../generation';
import { supergraphId } from '../../generation';
import { until } from '../versions.test-util';
import { createSwap } from './index';
import type { SwapParts } from './state';

/** A generation of `sdl`: enough for the swap to serve and replace it. */
function generationOf(sdl: string): Generation<object> {
	return {
		id: supergraphId(sdl),
		info: { id: supergraphId(sdl) },
		graxia: {
			ready: Promise.resolve(),
			dispose: async () => {},
		},
	} as unknown as Generation<object>;
}

test('the watcher reads the file once as it starts, so a change made while the router started is served', async () => {
	let reads = 0;
	const built: string[] = [];
	const parts = {
		// The file changed after the router read it and before the watcher armed: no event will tell.
		source: {
			schedule: { kind: 'watch', path: import.meta.path, debounceMs: 10 },
			read: async () => {
				reads++;
				return { sdl: 'changed while starting', confirm() {} };
			},
		},
		build: (sdl: string) => {
			built.push(sdl);
			return generationOf(sdl);
		},
		drainMs: 0,
		report(error: unknown) {
			throw error;
		},
		notStarted: (member: string) => new Error(member),
	} as unknown as SwapParts<object>;
	const swap = createSwap(parts);
	const first = swap.adopt(generationOf('first'));
	swap.watch();
	await until(() => swap.active !== first);
	expect(reads).toBe(1);
	expect(built).toEqual(['changed while starting']);
	await swap.close();
});
