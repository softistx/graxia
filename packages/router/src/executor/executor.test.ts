import { describe, expect, test } from 'bun:test';
import { parse } from 'graphql';
import { bareState } from '../plan/dry';
import { defineRouterPlugin } from '../plugins/define';
import { createRouterPluginEngine } from '../plugins/engine';
import { carryState } from '../plugins/state';
import { createExecutor } from './executor';

/** An executor of `users` whose plugin logs the fields of each root step; the subgraph answers nothing. */
function executorWith(steps: string[][]) {
	const plugin = defineRouterPlugin({
		name: 'steps',
		onPlan: ({ kind, fieldNodes }) => {
			steps.push([kind, ...fieldNodes.map((node) => node.name.value)]);
		},
	});
	return createExecutor({
		subgraph: 'users',
		url: 'http://users.local/graphql',
		where: 'in process',
		timeoutMs: 1000,
		transport: async () => Response.json({ data: {} }),
		forward: 'coded',
		exposeErrors: true,
		phases: createRouterPluginEngine([plugin]),
	});
}

/** The context of an operation, as the router's own plugin makes it. */
const context = () =>
	(carryState.onContext as (payload: { state: object }) => object)({
		state: bareState(),
	});

describe('the root step of a request', () => {
	test('a request merged from root fields and an entity fetch reports its root fields', async () => {
		const steps: string[][] = [];
		await executorWith(steps)({
			document: parse(
				'query ($r: [_Any!]!) { _0_me: me { id } _1__entities: _entities(representations: $r) { __typename } _2_users: users { id } }',
			),
			variables: { r: [] },
			context: context(),
		});
		expect(steps).toEqual([['root', 'me', 'users']]);
	});

	test('an entity fetch alone is no root step', async () => {
		const steps: string[][] = [];
		await executorWith(steps)({
			document: parse(
				'query ($r: [_Any!]!) { _entities(representations: $r) { __typename } }',
			),
			variables: { r: [] },
			context: context(),
		});
		expect(steps).toEqual([]);
	});
});
