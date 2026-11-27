import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { parseRouterConfig } from './schema';

const SDL = 'type Query { a: Int }';

/** The message of the error `parseRouterConfig` throws. */
function refused(config: unknown): string {
	try {
		parseRouterConfig(config);
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('the config was accepted');
}

describe('a valid config', () => {
	test('is returned as it is', () => {
		const config = {
			supergraph: SDL,
			subscriptions: { sse: true },
			planCache: { max: 50, warmup: false },
			server: { port: 0 },
		};
		expect(parseRouterConfig(config)).toBe(config);
	});

	test('accepts subscriptions.refusalFix, a function', () => {
		const config = {
			supergraph: SDL,
			subscriptions: { refusalFix: () => 'Use the gateway.' },
		};
		expect(parseRouterConfig(config)).toBe(config);
		expect(
			refused({ supergraph: SDL, subscriptions: { refusalFix: 'text' } }),
		).toContain('subscriptions.refusalFix');
	});

	test('subgraphs alone are enough', () => {
		parseRouterConfig({
			subgraphs: { products: { url: 'https://products.internal/graphql' } },
		});
	});
});

describe('the errors name the key path and a fix', () => {
	test('a subgraph url that is not absolute', () => {
		expect(
			refused({ subgraphs: { products: { url: 'products.internal' } } }),
		).toBe(
			'router config: subgraphs.products.url must be an absolute http(s) URL with no credentials, such as https://products.internal/graphql; got "products.internal".',
		);
	});

	test('an unknown key suggests the closest one', () => {
		const message = refused({ supergraph: SDL, subgraphTimeout: 1000 });
		expect(message).toStartWith('router config: ');
		expect(message).toContain('subgraphTimeout');
		expect(message).toContain('subgraphTimeoutMs');
	});

	test('a wrong type in a nested option', () => {
		expect(refused({ supergraph: SDL, planCache: { max: 'many' } })).toContain(
			'planCache.max',
		);
		expect(
			refused({ supergraph: SDL, subscriptions: { sse: { heartbeatMs: -1 } } }),
		).toContain('subscriptions.sse');
	});

	test('a server port out of range', () => {
		expect(refused({ supergraph: SDL, server: { port: 70_000 } })).toContain(
			'server.port',
		);
	});

	test('no supergraph and no subgraphs', () => {
		expect(refused({})).toContain('needs a supergraph');
	});

	test('signing without keys', () => {
		expect(refused({ supergraph: SDL, signing: { ttlSeconds: 30 } })).toContain(
			'signing needs keys',
		);
	});

	test('a short secret', () => {
		expect(
			refused({ supergraph: SDL, keys: { kid: 'k', secret: 'short' } }),
		).toContain('keys');
	});

	test('schema and internalPlugins are not config', () => {
		expect(refused({ supergraph: SDL, schema: {} })).toContain('schema');
		expect(refused({ supergraph: SDL, internalPlugins: [] })).toContain(
			'internalPlugins',
		);
	});

	test('every issue is listed, one line each', () => {
		const lines = refused({
			subgraphs: { a: { url: 'nope' }, b: { url: 'nope' } },
		}).split('\n');
		expect(lines).toHaveLength(2);
		expect(lines[1]).toContain('subgraphs.b.url');
	});

	test('a config that is not an object', () => {
		expect(refused('nope')).toContain('router config:');
	});
});
