import { describe, expect, test } from 'bun:test';
import { SubgraphError } from '../../errors';
import type { Upstream } from '../upstream';
import { reconnecting } from './reconnect';
import { SocketAged } from './state';

const result = (n: number) => ({ data: { n } }) as never;

/** An upstream that yields `items` then ends with `ending` (a thrown error or done). */
function fake(
	items: number[],
	ending?: unknown,
): Upstream & { closed: number } {
	const queue = [...items];
	const upstream = {
		status: 101,
		headers: new Headers(),
		closed: 0,
		async next() {
			const n = queue.shift();
			if (n !== undefined) return { done: false as const, value: result(n) };
			if (ending) throw ending;
			return { done: true as const, value: undefined };
		},
		async close() {
			upstream.closed++;
		},
	};
	return upstream;
}

const aged = () => new SocketAged('feed', 'closed (code 4403)');
const drain = async (upstream: Upstream) => {
	const seen: unknown[] = [];
	for (;;) {
		const step = await upstream.next();
		if (step.done) return seen;
		seen.push((step.value as { data: { n: number } }).data.n);
	}
};

describe('reconnecting', () => {
	test('reopens on the age limit and goes on with the same stream', async () => {
		let reopened = 0;
		const upstream = reconnecting(
			fake([1], aged()),
			async () => {
				reopened++;
				return fake([2, 3]);
			},
			0,
		);
		expect(await drain(upstream)).toEqual([1, 2, 3]);
		expect(reopened).toBe(1);
	});

	test('a reopened socket that ends at once ends the stream: no loop', async () => {
		let reopened = 0;
		const upstream = reconnecting(
			fake([], aged()),
			async () => {
				reopened++;
				return fake([], aged());
			},
			60_000,
		);
		await expect(drain(upstream)).rejects.toBeInstanceOf(SocketAged);
		expect(reopened).toBe(1);
	});

	test('a refused reopening ends the stream with the first error', async () => {
		const first = aged();
		const refused = new SubgraphError(
			'SUBGRAPH_UNAVAILABLE',
			'feed',
			'refused',
		);
		const upstream = reconnecting(fake([], first), async () => {
			throw refused;
		});
		await expect(drain(upstream)).rejects.toBe(first);
		expect(first.cause).toBe(refused);
	});

	test('an early close that is not the age limit is not retried', async () => {
		const early = new SubgraphError('SUBGRAPH_UNAVAILABLE', 'feed', 'early');
		let reopened = 0;
		const upstream = reconnecting(fake([1], early), async () => {
			reopened++;
			return fake([]);
		});
		await expect(drain(upstream)).rejects.toBe(early);
		expect(reopened).toBe(0);
	});

	test('closing closes the socket in use, and a reopening after it is closed too', async () => {
		const first = fake([], aged());
		let late: ReturnType<typeof fake> | undefined;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const upstream = reconnecting(first, async () => {
			await gate;
			late = fake([]);
			return late;
		});
		const reading = upstream.next();
		await Bun.sleep(5);
		await upstream.close();
		release();
		expect(await reading).toEqual({ done: true, value: undefined });
		expect(late?.closed).toBe(1);
	});
});
