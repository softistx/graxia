import { afterAll, describe, expect, test } from 'bun:test';
import { redisCache } from '@softistx/graxia-redis';
import { createPlanCache } from './cache';
import { resolvePlanCache } from './options';

const url = process.env['REDIS_URL'];

describe.skipIf(!url)('the plan cache over Redis', () => {
	const prefix = `graxia:plan-test:${crypto.randomUUID()}:`;
	const store = redisCache({ url: url as string, prefix });
	afterAll(async () => {
		await store.dispose?.();
	});

	test('a plan one router stored is read by another, with a ttl', async () => {
		const options = resolvePlanCache({ store, ttlMs: 5000 });
		if (!options) throw new Error('planCache is off');
		const steps = [
			{
				index: 0,
				kind: 'root' as const,
				typeName: 'Query',
				subgraph: 'users',
				fields: ['me'],
				fetches: [],
				dependsOn: [],
			},
		];
		await createPlanCache(options).set('k', steps, true);
		expect(await createPlanCache(options).get('k')).toEqual(steps);
	});
});
