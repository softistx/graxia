import { describe, expect, test } from 'bun:test';
import { definePlugin } from '@softistx/graxia';
import { defineRouterPlugin } from './define';
import { createRouterPluginEngine, NO_PHASES } from './engine';

describe('createRouterPluginEngine', () => {
	test('orders each phase like core: pre, the others, post, declaration order inside', () => {
		const named = (name: string, enforce?: 'pre' | 'post') =>
			defineRouterPlugin({
				name,
				enforce,
				onSubgraphRequest: () => {},
				onPlan: () => {},
			});
		const { hooks } = createRouterPluginEngine([
			named('post-1', 'post'),
			named('a'),
			named('pre-1', 'pre'),
			named('b'),
			named('pre-2', 'pre'),
			named('post-2', 'post'),
		]);
		const order = ['pre-1', 'pre-2', 'a', 'b', 'post-1', 'post-2'];
		expect(hooks.onSubgraphRequest.map((hook) => hook.plugin)).toEqual(order);
		expect(hooks.onPlan.map((hook) => hook.plugin)).toEqual(order);
		expect(hooks.onSupergraph).toEqual([]);
	});

	test('built-ins sit around the host plugins, whatever their enforce', () => {
		const named = (name: string, enforce?: 'pre' | 'post') =>
			defineRouterPlugin({ name, enforce, onSubgraphRequest: () => {} });
		const first = named('first', 'post');
		const last = named('last', 'pre');
		const engine = createRouterPluginEngine(
			[named('post', 'post'), named('pre', 'pre')],
			{ first: [first], last: [last] },
		);
		expect(engine.hooks.onSubgraphRequest.map((hook) => hook.plugin)).toEqual([
			'first',
			'pre',
			'post',
			'last',
		]);
		expect(engine.internal).toEqual([first, last]);
		expect(engine.perCall).toBe(true);
		expect(createRouterPluginEngine([]).internal).toEqual([]);
	});

	test('a hook keeps its plugin as this', () => {
		class Counting {
			readonly name = 'counting';
			seen: string[] = [];
			onSubgraphResponse({ subgraph }: { subgraph: string }) {
				this.seen.push(subgraph);
			}
		}
		const plugin = new Counting();
		const { hooks } = createRouterPluginEngine([plugin]);
		void hooks.onSubgraphResponse[0]?.run({ subgraph: 'users' } as never);
		expect(plugin.seen).toEqual(['users']);
	});

	test('says which plugins make the router carry the state and wrap the calls', () => {
		const plain = definePlugin({ name: 'plain', onContext: () => ({}) });
		const boot = defineRouterPlugin({ name: 'boot', onSupergraph: () => {} });
		const plan = defineRouterPlugin({ name: 'plan', onPlan: () => {} });
		const call = defineRouterPlugin({
			name: 'call',
			onSubgraphError: () => {},
		});
		expect(NO_PHASES).toMatchObject({ perCall: false, perOperation: false });
		expect(createRouterPluginEngine([plain, boot])).toMatchObject({
			perCall: false,
			perOperation: false,
		});
		expect(createRouterPluginEngine([plain, plan])).toMatchObject({
			perCall: false,
			perOperation: true,
		});
		expect(createRouterPluginEngine([call])).toMatchObject({
			perCall: true,
			perOperation: true,
		});
	});
});
