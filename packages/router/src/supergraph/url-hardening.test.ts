import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { resolveSource } from './source';
import { startVersion, until, whoAnswers } from './versions.test-util';

const SDL = 'type Query { a: Int }';

function serve(fetch: (request: Request) => Response) {
	const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch });
	return {
		url: `http://127.0.0.1:${server.port}/s`,
		stop: () => server.stop(true),
	};
}

describe('plain http', () => {
	test.each([
		['a remote host', 'http://registry.example.com/s'],
		['a private address', 'http://10.0.0.5/s'],
		[
			'a host that only starts like localhost',
			'http://localhost.example.com/s',
		],
	])('%s is refused with the fix', (_name, url) => {
		expect(() => resolveSource({ url })).toThrow(GraxiaConfigError);
		expect(() => resolveSource({ url })).toThrow(/https.*allowInsecure/);
	});

	test.each([
		'http://localhost:4000/s',
		'http://127.0.0.1:4000/s',
		'http://[::1]:4000/s',
		'https://registry.example.com/s',
	])('%s is accepted', (url) => {
		expect(resolveSource({ url })).toBeDefined();
	});

	test('allowInsecure accepts a remote http url', () => {
		expect(
			resolveSource({
				url: 'http://registry.example.com/s',
				allowInsecure: true,
			}),
		).toBeDefined();
	});

	test('allowInsecure must be a boolean', () => {
		expect(() =>
			resolveSource({
				url: 'https://x.example.com/s',
				allowInsecure: 'yes' as never,
			}),
		).toThrow(/allowInsecure must be true or false/);
	});

	test('createRouter refuses it too', () => {
		expect(() =>
			createRouter({ supergraph: { url: 'http://registry.example.com/s' } }),
		).toThrow(/plain http/);
	});

	test('a redirect to plain http outside localhost is refused', async () => {
		const target = 'http://registry.example.com/s';
		const remote = serve(() => Response.redirect(target, 302));
		const source = resolveSource({ url: remote.url });
		const read = source?.read(new AbortController().signal);
		// The redirect cannot be followed (no such host): the read fails either way,
		// and never serves what the host sent.
		await expect(read).rejects.toThrow(GraxiaConfigError);
		await remote.stop();
	});
});

describe('maxBytes', () => {
	test('a body over the cap is refused and names the option', async () => {
		const remote = serve(() => new Response('x'.repeat(2000)));
		const source = resolveSource({ url: remote.url, maxBytes: 1000 });
		await expect(source?.read(new AbortController().signal)).rejects.toThrow(
			/supergraph\.maxBytes \(1000 bytes\)/,
		);
		await remote.stop();
	});

	test('a Content-Length over the cap is refused', async () => {
		const remote = serve(() => new Response('x'.repeat(5000)));
		const source = resolveSource({ url: remote.url, maxBytes: 1000 });
		const error = (await source
			?.read(new AbortController().signal)
			.catch((e: unknown) => e)) as Error;
		expect(error).toBeInstanceOf(GraxiaConfigError);
		expect(error.message).toMatch(/maxBytes \(1000 bytes\)/);
		await remote.stop();
	});

	test('a chunked body that grows past the cap is aborted', async () => {
		let sent = 0;
		const remote = serve(
			() =>
				new Response(
					new ReadableStream({
						async pull(controller) {
							sent += 1;
							controller.enqueue(new TextEncoder().encode('x'.repeat(400)));
							await Bun.sleep(1);
							if (sent > 200) controller.close();
						},
					}),
				),
		);
		const source = resolveSource({ url: remote.url, maxBytes: 1000 });
		await expect(source?.read(new AbortController().signal)).rejects.toThrow(
			/maxBytes/,
		);
		expect(sent).toBeLessThan(50);
		await remote.stop();
	});

	test('a body at the cap is read, and the default is 10 MiB', async () => {
		const remote = serve(() => new Response(SDL));
		const exact = resolveSource({ url: remote.url, maxBytes: SDL.length });
		expect((await exact?.read(new AbortController().signal))?.sdl).toBe(SDL);
		const big = serve(() => new Response('x'.repeat(10 * 1024 * 1024 + 1)));
		await expect(
			resolveSource({ url: big.url })?.read(new AbortController().signal),
		).rejects.toThrow(/10485760 bytes/);
		await remote.stop();
		await big.stop();
	});

	test.each([0, -1, 1.5, Number.NaN])(
		'maxBytes %p is a GraxiaConfigError',
		(maxBytes) => {
			expect(() =>
				resolveSource({ url: 'https://x.example.com/s', maxBytes }),
			).toThrow(/supergraph\.maxBytes must be a whole number/);
		},
	);

	test('a refused body keeps the previous generation serving and is reported once', async () => {
		const v1 = await startVersion('v1');
		let big = false;
		const remote = serve(
			() => new Response(big ? 'x'.repeat(200_000) : v1.sdl),
		);
		const reported: unknown[] = [];
		await using router = createRouter({
			supergraph: { url: remote.url, pollMs: 20, maxBytes: 100_000 },
			onUnexpected: (error) => void reported.push(error),
		});
		await router.ready;
		big = true;
		await until(() => reported.length > 0);
		await Bun.sleep(100);
		expect(reported).toHaveLength(1);
		expect(reported[0]).toBeInstanceOf(GraxiaConfigError);
		expect((reported[0] as Error).message).toMatch(/maxBytes/);
		expect(await whoAnswers(router)).toBe('v1');
		await remote.stop();
		await v1.stop();
	});
});
