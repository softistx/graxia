import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { CONFIG_SCHEMA, parseRouterConfig } from './schema';

const SECRET = 'a-secret-of-at-least-thirty-two-bytes!';

/** A valid value for each top-level option: a new option of the schema needs one here. */
const VALID: Record<string, unknown> = {
	supergraph: 'type Query { a: Int }',
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
	reload: { drainMs: 10 },
	keys: { kid: '2026-11', secret: SECRET },
	signing: { ttlSeconds: 30 },
	propagate: { headers: ['x-tenant'] },
	planCache: { max: 10 },
	subgraphTimeoutMs: 1000,
	subgraphMaxResponseBytes: 1024,
	forwardSubgraphErrors: 'verbatim',
	health: { livePath: '/live', readyPath: '/ready', drainDelayMs: 500 },
	server: { port: 0, hostname: '127.0.0.1' },
	dev: { debounceMs: 50, events: '/__dev', watch: ['./sdl'] },
	path: '/graphql',
	context: () => ({}),
	asyncContext: true,
	shutdownTimeout: 100,
	plugins: [],
	limits: { depth: 12 },
	caches: { parse: { max: 10 } },
	batching: { limit: 5 },
	uploads: { files: 2 },
	subscriptions: { sse: true },
	incremental: { format: 'graphql17' },
	csrf: { requireHeader: true },
	trustedDocuments: { mode: 'mixed' },
	telemetry: false,
	introspection: false,
	suggestions: false,
	onUnexpected: false,
	maskError: (error: unknown) => error,
	maskErrors: true,
	errorHttp: true,
	explain: true,
};

describe('every option of the schema', () => {
	test('has a sample here, and the samples are all schema options', () => {
		expect(Object.keys(VALID).sort()).toEqual(
			Object.keys(CONFIG_SCHEMA.shape).sort(),
		);
	});

	for (const [key, value] of Object.entries(VALID))
		test(`${key} accepts a valid value`, () => {
			const base =
				key === 'supergraph' ? {} : { supergraph: VALID['supergraph'] };
			const config =
				key === 'subgraphs' ? { subgraphs: value } : { ...base, [key]: value };
			// `signing` needs `keys`
			const full =
				key === 'signing' ? { ...config, keys: VALID['keys'] } : config;
			expect(parseRouterConfig(full)).toBe(full);
		});
});

describe('a refused value never echoes a secret', () => {
	function refused(config: unknown): string {
		try {
			parseRouterConfig(config);
		} catch (error) {
			expect(error).toBeInstanceOf(GraxiaConfigError);
			return (error as Error).message;
		}
		throw new Error('the config was accepted');
	}
	const base = { supergraph: 'type Query { a: Int }' };

	test('a short key secret', () => {
		const message = refused({ ...base, keys: { kid: 'k', secret: 'hunter2' } });
		expect(message).toContain('keys.secret');
		expect(message).not.toContain('hunter2');
		expect(message).toContain('got <redacted>');
	});

	test('keys that are not an object', () => {
		expect(refused({ ...base, keys: 'hunter2' })).not.toContain('hunter2');
	});

	test('a rotated key secret', () => {
		const message = refused({
			...base,
			keys: { current: { kid: 'a', secret: 'hunter2' } },
		});
		expect(message).not.toContain('hunter2');
	});

	test('the headers of a subgraph and of the supergraph', () => {
		const bad = { authorization: 12 };
		expect(
			refused({
				subgraphs: { a: { url: 'https://a.internal/g', headers: bad } },
			}),
		).not.toContain('authorization');
		expect(
			refused({
				supergraph: { url: 'https://a.internal/s', headers: 'Bearer tkn' },
			}),
		).not.toContain('Bearer tkn');
	});

	test('the credentials of a url', () => {
		const message = refused({
			subgraphs: { a: { url: 'https://user:pw@a.internal/graphql' } },
		});
		expect(message).not.toContain('pw@');
		expect(message).toContain('<redacted>@');
	});

	test('an ordinary refused value is still shown', () => {
		expect(refused({ ...base, subgraphTimeoutMs: 'soon' })).toContain('"soon"');
	});
});
