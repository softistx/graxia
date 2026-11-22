import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import type { OnSupergraphPayload } from '../plugins/types';
import {
	startVersion,
	supergraphFile,
	until,
	type Version,
	whoAnswers,
} from './versions.test-util';

let v1: Version;
let v2: Version;
beforeAll(async () => {
	[v1, v2] = await Promise.all([startVersion('v1'), startVersion('v2')]);
});
afterAll(() => Promise.all([v1.stop(), v2.stop()]));

describe('a file source', () => {
	test('serves the file, swaps when it is replaced, and tells onSupergraph what it replaced', async () => {
		const seen: OnSupergraphPayload[] = [];
		const registry = defineRouterPlugin({
			name: 'registry',
			onSupergraph: (supergraph) => void seen.push(supergraph),
		});
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: { debounceMs: 20 } },
			plugins: [registry],
			reload: { drainMs: 200 },
		});
		await router.ready;
		const first = router.supergraph;
		expect(await whoAnswers(router)).toBe('v1');
		await dir.replace(v2.sdl);
		await until(() => router.supergraph.id !== first.id);
		expect(await whoAnswers(router)).toBe('v2');
		expect(seen.map(({ previous }) => previous?.id)).toEqual([
			undefined,
			first.id,
		]);
		expect(router.supergraph.sdl).toBe(v2.sdl);
		await dir.remove();
	});

	test('a file that is written again with the same content swaps nothing', async () => {
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		await router.ready;
		const { id } = router.supergraph;
		await dir.replace(v1.sdl);
		expect(await router.reload()).toEqual({ id, changed: false });
		await dir.replace(v2.sdl);
		const swapped = await router.reload();
		expect(swapped.changed).toBe(true);
		expect(swapped.id).toBe(router.supergraph.id);
		expect(swapped.id).not.toBe(id);
		await dir.remove();
	});

	test('a missing file fails ready with a GraxiaConfigError that names it', async () => {
		const reported: unknown[] = [];
		const router = createRouter({
			supergraph: { file: '/nonexistent/supergraph.graphql' },
			onUnexpected: (error) => reported.push(error),
		});
		const reason = await router.ready.catch((error: unknown) => error);
		expect(reason).toBeInstanceOf(GraxiaConfigError);
		expect((reason as Error).message).toContain(
			'/nonexistent/supergraph.graphql',
		);
		expect(reported).toEqual([reason]);
		await router.dispose();
	});
});

describe('a swap under traffic', () => {
	test('a request loop meets no failed request across several swaps', async () => {
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 500 },
		});
		await router.ready;
		const answers = new Map<string, number>();
		let running = true;
		const loop = async () => {
			while (running) {
				const answer = await whoAnswers(router);
				answers.set(answer, (answers.get(answer) ?? 0) + 1);
			}
		};
		const loops = [loop(), loop(), loop(), loop()];
		for (const next of [v2, v1, v2, v1, v2]) {
			await Bun.sleep(20);
			await dir.replace(next.sdl);
			expect((await router.reload()).changed).toBe(true);
		}
		await Bun.sleep(20);
		running = false;
		await Promise.all(loops);
		expect([...answers.keys()].sort()).toEqual(['v1', 'v2']);
		expect(
			[...answers.keys()].filter((key) => key.startsWith('failed')),
		).toEqual([]);
		await dir.remove();
	});

	test('a request in flight finishes on the supergraph it started on', async () => {
		const slow = await startVersion('old');
		const dir = await supergraphFile(slow.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 5_000 },
		});
		await router.ready;
		const release = slow.hold();
		const inFlight = whoAnswers(router);
		await Bun.sleep(50);
		await dir.replace(v2.sdl);
		await router.reload();
		expect(await whoAnswers(router)).toBe('v2');
		release();
		expect(await inFlight).toBe('old');
		await slow.stop();
		await dir.remove();
	});

	test('dispose does not wait for the drain, and aborts a request still in flight', async () => {
		const slow = await startVersion('old');
		const dir = await supergraphFile(slow.sdl);
		const router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 60_000 },
			onUnexpected: false,
		});
		await router.ready;
		slow.hold();
		const inFlight = whoAnswers(router);
		await Bun.sleep(50);
		await dir.replace(v2.sdl);
		await router.reload();
		const started = performance.now();
		await router.dispose({ timeout: 100 });
		expect(performance.now() - started).toBeLessThan(2_000);
		await inFlight;
		await slow.stop();
		await dir.remove();
	});
});

describe('a supergraph that cannot be served', () => {
	test('is kept out: the old one serves, reload rejects, the watcher reports once', async () => {
		const reported: unknown[] = [];
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: { debounceMs: 20 } },
			onUnexpected: (error) => void reported.push(error),
		});
		await router.ready;
		const { id } = router.supergraph;
		await dir.replace('type Query { not: Supergraph }');
		await until(() => reported.length > 0);
		await dir.replace('type Query { not: Supergraph }');
		await Bun.sleep(150);
		expect(reported).toHaveLength(1);
		expect(reported[0]).toBeInstanceOf(GraxiaConfigError);
		expect(
			await router.reload().catch((error: unknown) => error),
		).toBeInstanceOf(GraxiaConfigError);
		expect(router.supergraph.id).toBe(id);
		expect(await whoAnswers(router)).toBe('v1');
		// The next good file is taken.
		await dir.replace(v2.sdl);
		await until(() => router.supergraph.id !== id);
		expect(await whoAnswers(router)).toBe('v2');
		await dir.remove();
	});

	test('an onSupergraph hook that throws refuses the new supergraph', async () => {
		const refuse = defineRouterPlugin({
			name: 'gate',
			onSupergraph: ({ sdl }) => {
				if (sdl === v2.sdl) throw new Error('not this one');
			},
		});
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			plugins: [refuse],
		});
		await router.ready;
		await dir.replace(v2.sdl);
		await expect(router.reload()).rejects.toThrow('not this one');
		expect(await whoAnswers(router)).toBe('v1');
		await dir.remove();
	});

	test('reload without a file or a url is a GraxiaConfigError', async () => {
		await using router = createRouter({ supergraph: v1.sdl });
		await expect(router.reload()).rejects.toBeInstanceOf(GraxiaConfigError);
	});

	test('reload before the router is ready rejects with a clear message, and with the start failure when the first read failed', async () => {
		const dir = await supergraphFile(v1.sdl);
		const router = createRouter({
			supergraph: { file: dir.file, watch: false },
			onUnexpected: false,
		});
		await expect(router.reload()).rejects.toThrow(/not started yet/);
		await router.ready;
		await dir.remove();
		const broken = createRouter({
			supergraph: { file: `${dir.file}.missing`, watch: false },
			onUnexpected: false,
		});
		await broken.ready.catch(() => {});
		await expect(broken.reload()).rejects.toThrow(/could not read/);
		await router.dispose();
		await broken.dispose();
	});

	test('a router that composes has no source whatever its state', async () => {
		const router = createRouter({
			subgraphs: { users: { url: 'http://127.0.0.1:1/graphql' } },
			onUnexpected: false,
		});
		await expect(router.reload()).rejects.toThrow(/no file or url/);
		await router.dispose();
	});
});
