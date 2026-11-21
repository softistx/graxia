import { describe, expect, test } from 'bun:test';
import type { ExecutionResult } from 'graphql';
import { definePlugin } from '../plugins/define';
import type { OnExecuteDone } from '../plugins/types';
import { createGraxia } from './create-graxia';
import { schema } from './fixtures.test-util';

/** A plugin whose after-hook of `stage` adds `key` to the result's extensions, over the ones it reads. */
function stamping(
	name: string,
	key: string,
	seen: unknown[] = [],
	stage: 'onExecute' | 'onSubscribe' = 'onExecute',
) {
	return definePlugin({
		name,
		[stage]:
			() =>
			({ result, setResult }: OnExecuteDone) => {
				const single = result as ExecutionResult;
				seen.push(single.extensions);
				setResult({
					...single,
					extensions: { ...single.extensions, [key]: true },
				});
			},
	});
}

describe('onExecute after-hooks compose', () => {
	test('a second after-hook reads the result the first one set', async () => {
		const seen: unknown[] = [];
		const graxia = createGraxia({
			schema,
			// After-hooks run in reverse plugin order: `inner` first, then `outer`.
			plugins: [stamping('outer', 'outer', seen), stamping('inner', 'inner')],
			onUnexpected: false,
		});
		expect(await graxia.execute({ document: '{ hello }' })).toEqual({
			data: { hello: 'world' },
			extensions: { inner: true, outer: true },
		});
		expect(seen).toEqual([{ inner: true }]);
	});

	test('`result` is read when the hook reads it, after an await included', async () => {
		let late: unknown;
		const reader = definePlugin({
			name: 'reader',
			onExecute: () => async (done) => {
				done.setResult({ data: { hello: 'replaced' } });
				await Promise.resolve();
				late = done.result;
			},
		});
		const graxia = createGraxia({
			schema,
			plugins: [reader],
			onUnexpected: false,
		});
		await graxia.execute({ document: '{ hello }' });
		expect(late).toEqual({ data: { hello: 'replaced' } });
	});

	test('onSubscribe after-hooks compose the same way', async () => {
		const seen: unknown[] = [];
		const answering = definePlugin({
			name: 'answering',
			enforce: 'pre',
			onSubscribe: ({ setResult }) => setResult({ data: { tick: 7 } }),
		});
		const graxia = createGraxia({
			schema,
			plugins: [
				answering,
				stamping('outer', 'outer', seen, 'onSubscribe'),
				stamping('inner', 'inner', [], 'onSubscribe'),
			],
			onUnexpected: false,
		});
		const response = await graxia.fetch(
			new Request('http://x/graphql', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'text/event-stream',
				},
				body: JSON.stringify({ query: 'subscription { tick }' }),
			}),
		);
		expect(await response.text()).toContain(
			'data: {"data":{"tick":7},"extensions":{"inner":true,"outer":true}}',
		);
		expect(seen).toEqual([{ inner: true }]);
	});
});
