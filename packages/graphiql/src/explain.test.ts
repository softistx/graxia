import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { browser, fakeAssets, host } from './fixtures.test-util';
import { createGraphiQL } from './graphiql';
import { DEV_HINT, devHintOf } from './options';

const page = (options = {}, context: Record<string, unknown> = {}) =>
	host(createGraphiQL({ enabled: true, ...options }, fakeAssets)).fetch(
		browser(),
		context,
	);

async function configOf(response: Response): Promise<Record<string, unknown>> {
	const html = await response.text();
	const raw = /data-config="([^"]*)"/.exec(html)?.[1] ?? '';
	return JSON.parse(
		raw
			.replace(/&quot;/g, '"')
			.replace(/&#39;/g, "'")
			.replace(/&lt;/g, '<')
			.replace(/&gt;/g, '>')
			.replace(/&amp;/g, '&'),
	);
}

describe('page config: explain and devEvents', () => {
	test('both are absent by default', async () => {
		const config = await configOf(await page());
		expect('explain' in config).toBe(false);
		expect('devEvents' in config).toBe(false);
	});

	test('the options put them in the config', async () => {
		const config = await configOf(
			await page({ explain: true, devEvents: '/__graxia/dev/events' }),
		);
		expect(config['explain']).toBe(true);
		expect(config['devEvents']).toBe('/__graxia/dev/events');
	});

	test('false options leave them out', async () => {
		const config = await configOf(
			await page({ explain: false, devEvents: false }),
		);
		expect('explain' in config).toBe(false);
		expect('devEvents' in config).toBe(false);
	});

	test('the dev hint of the server context turns them on', async () => {
		const config = await configOf(
			await page(
				{},
				{ [DEV_HINT]: { explain: true, events: '/__graxia/dev/events' } },
			),
		);
		expect(config['explain']).toBe(true);
		expect(config['devEvents']).toBe('/__graxia/dev/events');
	});

	test('an explicit false wins over the dev hint', async () => {
		const config = await configOf(
			await page(
				{ explain: false, devEvents: false },
				{ [DEV_HINT]: { explain: true, events: '/__graxia/dev/events' } },
			),
		);
		expect('explain' in config).toBe(false);
		expect('devEvents' in config).toBe(false);
	});

	test('the key is the literal the router writes, and events must be a same-origin path', () => {
		expect(DEV_HINT).toBe('graxia.dev');
		for (const events of [
			'//evil.test/x',
			'https://evil.test/x',
			'a b',
			'events',
		])
			expect(devHintOf({ [DEV_HINT]: { explain: true, events } })?.events).toBe(
				false,
			);
		expect(
			devHintOf({ [DEV_HINT]: { explain: true, events: '/x/y' } })?.events,
		).toBe('/x/y');
	});

	test('a malformed hint is ignored', () => {
		expect(devHintOf({})).toBeUndefined();
		expect(devHintOf({ [DEV_HINT]: 'yes' })).toBeUndefined();
		expect(devHintOf({ [DEV_HINT]: { explain: 1, events: 3 } })).toEqual({
			explain: false,
			events: false,
		});
	});

	test('devEvents is a path on the same origin', () => {
		for (const bad of ['https://evil.test/e', '//evil.test/e', 'events', ''])
			expect(() =>
				createGraphiQL({ enabled: true, devEvents: bad }, fakeAssets),
			).toThrow(GraxiaConfigError);
	});
});

describe('the CSP is unchanged', () => {
	test('explain and devEvents add no origin or directive', async () => {
		const plain = await page();
		const wide = await page(
			{ explain: true, devEvents: '/__graxia/dev/events' },
			{},
		);
		const csp = wide.headers.get('content-security-policy');
		expect(csp).toBe(plain.headers.get('content-security-policy'));
		expect(csp).toContain("connect-src 'self'");
		expect(csp).toContain("script-src 'self'");
		expect(csp).not.toMatch(/https?:\/\//);
		expect(await wide.text()).not.toMatch(/<script(?![^>]*\bsrc=)/);
	});
});
