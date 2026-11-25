import { describe, expect, test } from 'bun:test';
import { disposeHooks } from './dispose-hooks';

describe('disposeHooks', () => {
	test('reports the error of a teardown added after the dispose', async () => {
		const reported: unknown[] = [];
		const hooks = disposeHooks((error) => reported.push(error));
		await hooks.run();
		const boom = new Error('late teardown failed');
		hooks.add(() => {
			throw boom;
		});
		await Bun.sleep(5);
		expect(reported).toEqual([boom]);
	});

	test('runs a teardown added after the dispose at once, without a report when it succeeds', async () => {
		const reported: unknown[] = [];
		const hooks = disposeHooks((error) => reported.push(error));
		await hooks.run();
		let ran = false;
		hooks.add(async () => {
			ran = true;
		});
		await Bun.sleep(5);
		expect(ran).toBe(true);
		expect(reported).toEqual([]);
	});

	test('rethrows the first error of a normal run and does not report it twice', async () => {
		const reported: unknown[] = [];
		const hooks = disposeHooks((error) => reported.push(error));
		const boom = new Error('boom');
		hooks.add(() => {
			throw boom;
		});
		await expect(hooks.run()).rejects.toBe(boom);
		expect(reported).toEqual([]);
	});
});
