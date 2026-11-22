import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { resolveSource } from './source';
import {
	startVersion,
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

/** A registry that serves one SDL with an ETag, and records what each read sent. */
function registry(first: string) {
	const state = {
		sdl: first,
		etag: '"one"',
		reads: [] as (string | null)[],
		status: 200,
	};
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(request) {
			const sent = request.headers.get('if-none-match');
			state.reads.push(`${sent}|${request.headers.get('x-token')}`);
			if (state.status !== 200)
				return new Response('no', { status: state.status });
			if (sent === state.etag) return new Response(null, { status: 304 });
			return new Response(state.sdl, { headers: { etag: state.etag } });
		},
	});
	return {
		state,
		url: `http://127.0.0.1:${server.port}/supergraph.graphql`,
		stop: () => server.stop(true),
	};
}

describe('a url source', () => {
	test('polls with If-None-Match, sends its headers, and swaps when the SDL changes', async () => {
		const remote = registry(v1.sdl);
		await using router = createRouter({
			supergraph: {
				url: remote.url,
				pollMs: 30,
				headers: { 'x-token': 'secret' },
			},
			reload: { drainMs: 100 },
		});
		await router.ready;
		expect(await whoAnswers(router)).toBe('v1');
		await until(() => remote.state.reads.length >= 4);
		expect(remote.state.reads[0]).toBe('null|secret');
		expect(
			remote.state.reads.slice(1).every((read) => read === '"one"|secret'),
		).toBe(true);
		const { id } = router.supergraph;
		Object.assign(remote.state, { sdl: v2.sdl, etag: '"two"' });
		await until(() => router.supergraph.id !== id);
		expect(await whoAnswers(router)).toBe('v2');
		await remote.stop();
	});

	test('a registry that fails keeps the supergraph served and is reported once', async () => {
		const remote = registry(v1.sdl);
		const reported: unknown[] = [];
		await using router = createRouter({
			supergraph: { url: remote.url, pollMs: 20 },
			onUnexpected: (error) => void reported.push(error),
		});
		await router.ready;
		remote.state.status = 503;
		await until(() => reported.length > 0);
		await Bun.sleep(120);
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toContain('503');
		expect(await whoAnswers(router)).toBe('v1');
		// Back up: the poll recovers and a later failure is reported again.
		remote.state.status = 200;
		Object.assign(remote.state, { sdl: v2.sdl, etag: '"two"' });
		await until(() => router.supergraph.sdl === v2.sdl);
		await remote.stop();
	});

	test('pollMs 0 reads the url only at start and on reload()', async () => {
		const remote = registry(v1.sdl);
		await using router = createRouter({
			supergraph: { url: remote.url, pollMs: 0 },
		});
		await router.ready;
		await Bun.sleep(100);
		expect(remote.state.reads).toHaveLength(1);
		Object.assign(remote.state, { sdl: v2.sdl, etag: '"two"' });
		expect((await router.reload()).changed).toBe(true);
		expect(await whoAnswers(router)).toBe('v2');
		expect((await router.reload()).changed).toBe(false);
		await remote.stop();
	});
});

describe('the supergraph option', () => {
	test.each([
		['both file and url', { file: 'a', url: 'http://x.local/' }],
		['neither', {}],
		['an empty file', { file: ' ' }],
		['a url that is not http', { url: 'ftp://x.local/s' }],
		['a url that is not a url', { url: 'nowhere' }],
		['a pollMs that is not whole', { url: 'http://x.local/s', pollMs: 1.5 }],
		['null', null],
		[
			'a header that is not valid',
			{ url: 'http://x.local/s', headers: { 'bad name': 'x' } },
		],
		['a negative debounce', { file: 'a', watch: { debounceMs: -1 } }],
	])('%s is a GraxiaConfigError', (_name, supergraph) => {
		expect(() => createRouter({ supergraph: supergraph as never })).toThrow(
			GraxiaConfigError,
		);
	});

	test('reload.drainMs must be a whole number from 0', () => {
		expect(() =>
			createRouter({ supergraph: v1.sdl, reload: { drainMs: -1 } }),
		).toThrow(/reload\.drainMs/);
	});

	test('credentials in the url are not quoted in an error', async () => {
		const router = createRouter({
			supergraph: { url: 'http://user:hunter2@127.0.0.1:1/s' },
			onUnexpected: false,
		});
		const reason = (await router.ready.catch(
			(error: unknown) => error,
		)) as Error;
		expect(reason.message).not.toContain('hunter2');
		await router.dispose();
	});
});

describe('the url source', () => {
	test('a read that takes too long is a GraxiaConfigError that names the url', async () => {
		const slow = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch: () => new Promise<Response>(() => {}),
		});
		const source = resolveSource(
			{ url: `http://127.0.0.1:${slow.port}/s` },
			50,
		);
		await expect(source?.read(new AbortController().signal)).rejects.toThrow(
			/could not read the supergraph url/,
		);
		await slow.stop(true);
	});

	test('a body that takes too long is a GraxiaConfigError that names the url', async () => {
		const slow = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch: () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('type Query'));
						},
					}),
				),
		});
		const source = resolveSource(
			{ url: `http://127.0.0.1:${slow.port}/s` },
			80,
		);
		await expect(source?.read(new AbortController().signal)).rejects.toThrow(
			/could not read the supergraph url/,
		);
		await slow.stop(true);
	});

	test('dispose gives up a read that is pending', async () => {
		let hang = false;
		const remote = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch: () =>
				hang ? new Promise<Response>(() => {}) : new Response(v1.sdl),
		});
		const router = createRouter({
			supergraph: { url: `http://127.0.0.1:${remote.port}/s`, pollMs: 0 },
			onUnexpected: false,
		});
		await router.ready;
		hang = true;
		const pending = router.reload();
		const settled = pending.catch((error: Error) => error.message);
		await Bun.sleep(50);
		await router.dispose();
		expect(await settled).toMatch(/disposed while it reloaded/);
		await remote.stop(true);
	});
});
