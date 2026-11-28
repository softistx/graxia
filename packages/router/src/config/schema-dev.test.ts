import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { parseRouterConfig } from './schema';

const SUBGRAPHS = { users: { url: 'http://127.0.0.1:4001/graphql' } };

/** The message of the error `parseRouterConfig` throws for a config with these keys. */
function refused(more: object): string {
	try {
		parseRouterConfig({ subgraphs: SUBGRAPHS, ...more });
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('the config was accepted');
}

describe('dev.events', () => {
	test.each([
		['path', { path: '/api' }, '/api', 'path'],
		[
			'health.livePath',
			{ health: { livePath: '/live' } },
			'/live',
			'health.livePath',
		],
		[
			'health.readyPath',
			{ health: { readyPath: '/ready' } },
			'/ready',
			'health.readyPath',
		],
	])(
		'equal to a custom %s is refused, naming it',
		(_name, more, events, named) => {
			const message = refused({ ...more, dev: { events } });
			expect(message).toContain('dev.events');
			expect(message).toContain(events);
			expect(message).toContain(named);
		},
	);

	test('a path that none of them uses is accepted', () => {
		expect(() =>
			parseRouterConfig({
				subgraphs: SUBGRAPHS,
				path: '/api',
				health: { livePath: '/live', readyPath: '/ready' },
				dev: { events: '/__dev' },
			}),
		).not.toThrow();
	});
});
