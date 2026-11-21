import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { GraxiaPluginError } from '@softistx/graxia';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from './define';
import { phaseHarness } from './harness.test-util';
import type { OnSupergraphPayload } from './types';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const subgraphs = () => ({
	users: fx.users,
	products: fx.products,
	reviews: fx.reviews,
});

describe('onSupergraph', () => {
	test('reads the supergraph about to be served, once, before any request', async () => {
		const seen: OnSupergraphPayload[] = [];
		const plugin = defineRouterPlugin({
			name: 'registry',
			onSupergraph: (supergraph) => {
				seen.push(supergraph);
			},
		});
		await using router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(seen).toHaveLength(1);
		const supergraph = seen[0];
		expect(supergraph?.id).toMatch(/^[0-9a-f]{64}$/);
		expect(supergraph?.sdl).toContain('enum join__Graph');
		expect(supergraph?.schema).toBe(router.schema);
		expect(supergraph?.schema.getType('join__Graph')).toBeUndefined();
		expect(
			[...(supergraph?.subgraphs ?? [])].sort((a, b) =>
				a.name.localeCompare(b.name),
			),
		).toEqual([
			{ name: 'products', url: 'http://graxia.local/graphql' },
			{ name: 'reviews', url: 'http://graxia.local/graphql' },
			{ name: 'users', url: 'http://graxia.local/graphql' },
		]);
		expect(supergraph?.previous).toBeUndefined();
	});

	test('is awaited after every setup; ready waits for it', async () => {
		const log: string[] = [];
		const early = defineRouterPlugin({
			name: 'early',
			onSupergraph: async () => {
				await Bun.sleep(5);
				log.push('early:supergraph');
			},
			setup: () => {
				log.push('early:setup');
			},
		});
		const late = defineRouterPlugin({
			name: 'late',
			setup: () => {
				log.push('late:setup');
			},
			onSupergraph: () => {
				log.push('late:supergraph');
			},
		});
		const router = createRouter({
			subgraphs: subgraphs(),
			onUnexpected: false,
			plugins: [early, late],
		});
		await router.ready;
		log.push('ready');
		await router.dispose();
		expect(log).toEqual([
			'early:setup',
			'late:setup',
			'early:supergraph',
			'late:supergraph',
			'ready',
		]);
	});

	test('a hook that throws fails the start, named like a failed setup', async () => {
		const plugin = defineRouterPlugin({
			name: 'registry',
			onSupergraph: () => {
				throw new Error('the registry refused the schema');
			},
		});
		const router = createRouter({
			subgraphs: subgraphs(),
			onUnexpected: false,
			plugins: [plugin],
		});
		const failure = await router.ready.then(
			() => undefined,
			(error: unknown) => error,
		);
		expect(failure).toBeInstanceOf(GraxiaPluginError);
		expect((failure as GraxiaPluginError).message).toBe(
			'Plugin "registry" failed during setup: its onSupergraph hook threw: the registry refused the schema',
		);
		expect((failure as GraxiaPluginError).plugin).toBe('registry');
		await router.dispose();
	});
});
