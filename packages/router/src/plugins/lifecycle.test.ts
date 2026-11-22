import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { createGraxia, type GraxiaPlugin } from '@softistx/graxia';
import { buildSchema } from 'graphql';
import { defineRouterPlugin } from './define';
import { phaseHarness } from './harness.test-util';
import { createPluginLifecycle } from './lifecycle';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const schema = buildSchema('type Query { hello: String }');

/** A graxia instance over the next generation of a lifecycle, ready. */
async function generation(plugins: GraxiaPlugin[]) {
	const graxia = createGraxia({ schema, plugins, onUnexpected: false });
	await graxia.ready;
	return graxia;
}

describe('createPluginLifecycle', () => {
	test('setup runs in the first generation only, onDispose in none', async () => {
		const log: string[] = [];
		const named = (name: string): GraxiaPlugin => ({
			name,
			setup: () => {
				log.push(`${name}:setup`);
			},
			onContext: () => {
				log.push(`${name}:context`);
				return {};
			},
			onDispose: () => {
				log.push(`${name}:dispose`);
			},
		});
		const lifecycle = createPluginLifecycle([named('a'), named('b')]);
		const first = await generation(lifecycle.next());
		const second = await generation(lifecycle.next());
		await first.execute({ document: '{ hello }' });
		await second.execute({ document: '{ hello }' });
		await first.dispose();
		await second.dispose();
		expect(log).toEqual([
			'a:setup',
			'b:setup',
			'a:context',
			'b:context',
			'a:context',
			'b:context',
		]);
		await Promise.all([lifecycle.dispose(), lifecycle.dispose()]);
		expect(log.slice(6)).toEqual(['b:dispose', 'a:dispose']);
	});

	test('dispose follows the plugin order reversed, enforce included', async () => {
		const log: string[] = [];
		const named = (name: string, enforce?: 'pre' | 'post'): GraxiaPlugin => ({
			name,
			enforce,
			onDispose: () => {
				log.push(name);
			},
		});
		const lifecycle = createPluginLifecycle([
			named('post', 'post'),
			named('mid'),
			named('pre', 'pre'),
		]);
		await (await generation(lifecycle.next())).dispose();
		await lifecycle.dispose();
		expect(log).toEqual(['post', 'mid', 'pre']);
	});

	test('a plugin whose setup did not complete is not disposed of', async () => {
		const log: string[] = [];
		const lifecycle = createPluginLifecycle([
			{ name: 'ok', onDispose: () => void log.push('ok') },
			{
				name: 'fails',
				setup: () => {
					throw new Error('no database');
				},
				onDispose: () => void log.push('fails'),
			},
			{ name: 'after', onDispose: () => void log.push('after') },
		]);
		const graxia = createGraxia({
			schema,
			plugins: lifecycle.next(),
			onUnexpected: false,
		});
		await graxia.ready.catch(() => {});
		await graxia.dispose();
		await lifecycle.dispose();
		expect(log).toEqual(['ok']);
	});

	test('every onDispose runs; the first error is rethrown', async () => {
		const log: string[] = [];
		const lifecycle = createPluginLifecycle([
			{ name: 'a', onDispose: () => void log.push('a') },
			{
				name: 'b',
				onDispose: () => {
					throw new Error('b cannot close');
				},
			},
			{
				name: 'c',
				onDispose: () => {
					throw new Error('c cannot close');
				},
			},
		]);
		await (await generation(lifecycle.next())).dispose();
		await expect(lifecycle.dispose()).rejects.toThrow('c cannot close');
		await lifecycle.dispose().catch(() => {});
		expect(log).toEqual(['a']);
	});

	test('a frozen plugin, and one that reads this, work as they are', async () => {
		class Counter implements GraxiaPlugin {
			readonly name = 'counter';
			count = 0;
			onContext() {
				this.count += 1;
				return {};
			}
		}
		const counter = new Counter();
		const frozen = Object.freeze({ name: 'frozen', onContext: () => ({}) });
		const lifecycle = createPluginLifecycle([counter, frozen]);
		const [view] = lifecycle.next();
		expect(view?.name).toBe('counter');
		expect(view && 'onDispose' in view).toBe(false);
		const graxia = await generation(lifecycle.next());
		await graxia.execute({ document: '{ hello }' });
		expect(counter.count).toBe(1);
		await graxia.dispose();
	});
});

describe('the plugins of a router', () => {
	test('setup runs once and onDispose once, when the router is disposed of', async () => {
		const log: string[] = [];
		const plugin = defineRouterPlugin({
			name: 'pool',
			setup: () => {
				log.push('setup');
			},
			onSubgraphRequest: () => {
				log.push('call');
			},
			onDispose: () => {
				log.push('dispose');
			},
		});
		const router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(log).toEqual(['setup', 'call']);
		await Promise.all([router.dispose(), router.dispose()]);
		await router.dispose();
		expect(log).toEqual(['setup', 'call', 'dispose']);
	});

	test('dispose rejects with what an onDispose threw', async () => {
		const router = await routerWith([
			{
				name: 'pool',
				onDispose: () => {
					throw new Error('the pool cannot close');
				},
			},
		]);
		await expect(router.dispose()).rejects.toThrow('the pool cannot close');
	});
});
