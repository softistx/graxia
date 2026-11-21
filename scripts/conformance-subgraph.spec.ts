import { describe, expect, test } from 'bun:test';
import {
	fedtestArgs,
	MIN_NODE_MAJOR,
	pm2KillArgs,
	portOf,
	preflight,
	suiteEnv,
} from './conformance-subgraph';

describe('conformance:subgraph preflight', () => {
	test('starts with Node 24 or later and the licence accepted', () => {
		expect(preflight({ APOLLO_ELV2_LICENSE: 'accept' }, 'v24.21.0')).toEqual(
			[],
		);
		expect(preflight({ APOLLO_ELV2_LICENSE: 'accept' }, 'v25.0.0')).toEqual([]);
	});

	test('names an old or missing Node, with the version found', () => {
		const [old] = preflight({ APOLLO_ELV2_LICENSE: 'accept' }, 'v22.11.0');
		expect(old).toContain(`needs Node ${MIN_NODE_MAJOR} or later`);
		expect(old).toContain('found v22.11.0');
		const [none] = preflight({ APOLLO_ELV2_LICENSE: 'accept' }, null);
		expect(none).toContain('found none');
	});

	test('never accepts the Elastic licence on its own', () => {
		for (const env of [{}, { APOLLO_ELV2_LICENSE: 'yes' }]) {
			const problems = preflight(env, 'v24.0.0');
			expect(problems).toHaveLength(1);
			expect(problems[0]).toContain('APOLLO_ELV2_LICENSE=accept');
		}
	});
});

describe('conformance:subgraph run', () => {
	test('fedtest is pinned, runs on PM2 and fails on a required case', () => {
		const args = fedtestArgs('http://127.0.0.1:4001/graphql', ['--debug']);
		expect(args.join(' ')).toMatch(
			/^--yes --package @apollo\/federation-subgraph-compatibility@\d+\.\d+\.\d+ fedtest pm2 --endpoint http:\/\/127\.0\.0\.1:4001\/graphql --failOnRequired --debug$/,
		);
	});

	test('the port is PORT, 4001 by default, and anything else is refused', () => {
		expect(portOf({})).toBe(4001);
		expect(portOf({ PORT: '4101' })).toBe(4101);
		expect(() => portOf({ PORT: 'http' })).toThrow('PORT must be a port');
	});

	test("a port of the suite's own supergraph is refused", () => {
		for (const port of ['4000', '4002', '4003', '8088']) {
			expect(() => portOf({ PORT: port })).toThrow(
				`PORT ${port} is taken by the suite's own supergraph`,
			);
		}
	});

	test('PM2 lives in the run directory, never in the home of the user', () => {
		const env = suiteEnv(
			{ PM2_HOME: '/home/me/.pm2', PATH: '/bin' },
			'/tmp/run',
		);
		expect(env).toEqual({ PM2_HOME: '/tmp/run/pm2', PATH: '/bin' });
		expect(pm2KillArgs().join(' ')).toMatch(
			/^--yes --package @apollo\/federation-subgraph-compatibility@\d+\.\d+\.\d+ pm2 kill$/,
		);
	});
});
