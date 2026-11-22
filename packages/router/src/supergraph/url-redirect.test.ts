import { afterEach, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { resolveSource } from './source';
import { MAX_REDIRECTS } from './url-read';
import { startVersion, until, whoAnswers } from './versions.test-util';

const SDL = 'type Query { a: Int }';
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

function serve(fetch: (request: Request) => Response) {
	const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch });
	return {
		url: `http://127.0.0.1:${server.port}/s`,
		stop: () => server.stop(true),
	};
}

const signal = () => new AbortController().signal;

describe('redirects', () => {
	test('a hop to plain http outside localhost is refused before it is requested', async () => {
		const requested: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			requested.push(String(input));
			return new Response(null, {
				status: 302,
				headers: { location: 'http://registry.example.com/s' },
			});
		}) as typeof fetch;
		const source = resolveSource({ url: 'https://registry.example.com/sdl' });
		const error = (await source
			?.read(signal())
			.catch((e: unknown) => e)) as Error;
		expect(error).toBeInstanceOf(GraxiaConfigError);
		expect(error.message).toBe(
			'the supergraph url "https://registry.example.com/sdl" is plain http on "registry.example.com": the supergraph decides where signed calls and propagated headers go, so it is read over https. Use an https url, or set supergraph.allowInsecure: true for a network you trust (localhost is always allowed).',
		);
		expect(requested).toEqual(['https://registry.example.com/sdl']);
	});

	test('https to http to https is refused at the http hop', async () => {
		const requested: string[] = [];
		const hops = ['http://cdn.example.com/s', 'https://cdn.example.com/s'];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			requested.push(String(input));
			const next = hops.shift();
			return next === undefined
				? new Response(SDL)
				: new Response(null, { status: 307, headers: { location: next } });
		}) as typeof fetch;
		const source = resolveSource({ url: 'https://registry.example.com/sdl' });
		await expect(source?.read(signal())).rejects.toThrow(/plain http on "cdn/);
		expect(requested).toHaveLength(1);
	});

	test('a redirect to loopback http is followed', async () => {
		const target = serve(() => new Response(SDL));
		const origin = serve(() => Response.redirect(target.url, 302));
		const fetched = await resolveSource({ url: origin.url })?.read(signal());
		expect(fetched?.sdl).toBe(SDL);
		await origin.stop();
		await target.stop();
	});

	test('a relative Location is resolved and the headers stay on the same origin', async () => {
		const seen: (string | null)[] = [];
		const remote = serve((request) => {
			seen.push(request.headers.get('authorization'));
			return new URL(request.url).pathname === '/s'
				? new Response(null, { status: 302, headers: { location: '/final' } })
				: new Response(SDL);
		});
		const source = resolveSource({
			url: remote.url,
			headers: { authorization: 'Bearer t' },
		});
		expect((await source?.read(signal()))?.sdl).toBe(SDL);
		expect(seen).toEqual(['Bearer t', 'Bearer t']);
		await remote.stop();
	});

	test('the custom headers are dropped on a cross-origin hop', async () => {
		const seen: (string | null)[] = [];
		const target = serve((request) => {
			seen.push(request.headers.get('authorization'));
			return new Response(SDL);
		});
		const origin = serve((request) => {
			seen.push(request.headers.get('authorization'));
			return Response.redirect(target.url, 302);
		});
		const source = resolveSource({
			url: origin.url,
			headers: { authorization: 'Bearer secret' },
		});
		expect((await source?.read(signal()))?.sdl).toBe(SDL);
		expect(seen).toEqual(['Bearer secret', null]);
		await origin.stop();
		await target.stop();
	});

	test('more than the allowed hops is refused', async () => {
		let requests = 0;
		const remote = serve((request) => {
			requests += 1;
			return Response.redirect(`${request.url}x`, 302);
		});
		const error = (await resolveSource({ url: remote.url })
			?.read(signal())
			.catch((e: unknown) => e)) as Error;
		expect(error).toBeInstanceOf(GraxiaConfigError);
		expect(error.message).toMatch(
			new RegExp(`it redirected more than ${MAX_REDIRECTS} times`),
		);
		expect(requests).toBe(MAX_REDIRECTS + 1);
		await remote.stop();
	});

	test('a reload redirected to plain http keeps the old generation and is reported once', async () => {
		const v1 = await startVersion('v1');
		let redirect = false;
		const remote = serve(() =>
			redirect
				? Response.redirect('http://registry.example.com/s', 302)
				: new Response(v1.sdl),
		);
		const reported: unknown[] = [];
		await using router = createRouter({
			supergraph: { url: remote.url, pollMs: 20 },
			onUnexpected: (error) => void reported.push(error),
		});
		await router.ready;
		redirect = true;
		await until(() => reported.length > 0);
		await Bun.sleep(100);
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toMatch(/plain http on/);
		expect(await whoAnswers(router)).toBe('v1');
		await remote.stop();
		await v1.stop();
	});
});
