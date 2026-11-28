import { expect, test } from 'bun:test';
import type { Generation } from '../../generation';
import { createSwap } from './index';
import type { SwapParts } from './state';

/** A generation that records its disposal; its upgrade answers `upgrade`. */
function generation(id: string, upgrade: () => Promise<Response | undefined>) {
	const disposed = Promise.withResolvers<void>();
	const made = {
		id,
		info: { id },
		graxia: {
			ready: Promise.resolve(),
			upgrade,
			dispose: async () => disposed.resolve(),
		},
	} as unknown as Generation<object>;
	return { made, disposed: disposed.promise };
}

/** Whether `settled` resolves within `ms`. */
async function within(settled: Promise<void>, ms: number): Promise<boolean> {
	return Promise.race([
		settled.then(() => true),
		Bun.sleep(ms).then(() => false),
	]);
}

/** A swap that serves `old`, then `next` after one reload, with a drain of a minute. */
async function swapped(old: Generation<object>, next: Generation<object>) {
	const parts = {
		build: () => next,
		source: { read: async () => ({ sdl: 'next', confirm() {} }) },
		drainMs: 60_000,
		report() {},
		notStarted: (member: string) => new Error(member),
	} as unknown as SwapParts<object>;
	const swap = createSwap(parts);
	swap.adopt(old);
	return swap;
}

const REQUEST = new Request('http://x.local/graphql');
const SERVER = {} as Bun.Server<never>;

test('a refused upgrade does not hold the drain: the old generation is retired at once, not at drainMs', async () => {
	const old = generation(
		'old',
		async () => new Response(null, { status: 400 }),
	);
	const next = generation('next', async () => undefined);
	const swap = await swapped(old.made, next.made);
	const refusal = await swap.upgrade(REQUEST, SERVER as never);
	expect(refusal?.status).toBe(400);
	await swap.reload();
	expect(await within(old.disposed, 1_000)).toBe(true);
	await swap.close();
});

test('an upgrade that throws does not hold the drain either', async () => {
	const old = generation('old', async () => {
		throw new Error('upgrade failed');
	});
	const next = generation('next', async () => undefined);
	const swap = await swapped(old.made, next.made);
	await expect(swap.upgrade(REQUEST, SERVER as never)).rejects.toThrow(
		'upgrade failed',
	);
	await swap.reload();
	expect(await within(old.disposed, 1_000)).toBe(true);
	await swap.close();
});

test('an upgrade that succeeds holds the old generation until its socket closes (or drainMs)', async () => {
	const old = generation('old', async () => undefined);
	const next = generation('next', async () => undefined);
	const swap = await swapped(old.made, next.made);
	expect(await swap.upgrade(REQUEST, SERVER as never)).toBeUndefined();
	await swap.reload();
	expect(await within(old.disposed, 300)).toBe(false);
	await swap.close();
});
