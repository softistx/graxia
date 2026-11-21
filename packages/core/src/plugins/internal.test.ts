import { describe, expect, test } from 'bun:test';
import { createGraxia } from '../server/create-graxia';
import { schema } from '../server/fixtures.test-util';
import { definePlugin } from './define';
import { createPluginEngine } from './engine';
import { StateBag } from './state';
import type { GraxiaPlugin } from './types';

const base = () => ({
	request: new Request('http://localhost/graphql'),
	state: new StateBag(),
	serverContext: {},
});

/** A plugin that logs its `setup`, its `onRequest` hook and after-hook, and its `onDispose`. */
function logging(log: string[], name: string, enforce?: 'pre' | 'post') {
	return definePlugin({
		name,
		enforce,
		setup: () => void log.push(`${name}:setup`),
		onRequest: () => {
			log.push(`${name}:before`);
			return () => void log.push(`${name}:after`);
		},
		onDispose: () => void log.push(`${name}:dispose`),
	});
}

const engineOf = (
	plugins: GraxiaPlugin<any, any>[],
	internal: GraxiaPlugin<any, any>[],
) => createPluginEngine(plugins, undefined, undefined, internal);

describe('internal plugins', () => {
	test("run after the host's, `enforce: 'post'` ones included, and unwind first", async () => {
		const log: string[] = [];
		const engine = engineOf(
			[logging(log, 'host-post', 'post'), logging(log, 'host')],
			[logging(log, 'own-post', 'post'), logging(log, 'own-pre', 'pre')],
		);
		await engine.init();
		const stage = await engine.runners.onRequest(base());
		await stage.runAfter({ response: new Response() });
		await engine.dispose();
		const order = ['host', 'host-post', 'own-pre', 'own-post'];
		expect(log).toEqual([
			...order.map((name) => `${name}:setup`),
			...order.map((name) => `${name}:before`),
			...order.toReversed().map((name) => `${name}:after`),
			...order.toReversed().map((name) => `${name}:dispose`),
		]);
	});

	test('are not listed in `names` nor in `setup({ plugins })`, theirs included', async () => {
		const listed: (readonly string[])[] = [];
		const seeing = (name: string) =>
			definePlugin({ name, setup: (api) => void listed.push(api.plugins) });
		const engine = engineOf([seeing('host')], [seeing('own')]);
		await engine.init();
		expect(engine.names).toEqual(['host']);
		expect(listed).toEqual([['host'], ['host']]);
	});

	test('take no name: the same name as a host plugin, or twice, is accepted', async () => {
		const log: string[] = [];
		const engine = engineOf(
			[logging(log, 'same')],
			[logging(log, 'same'), logging(log, 'same')],
		);
		await engine.runners.onRequest(base());
		expect(log).toEqual(['same:before', 'same:before', 'same:before']);
	});

	test('count for `has`, so a stage only they hook still runs', () => {
		const own = definePlugin({ name: 'own', onExecute() {} });
		expect(engineOf([], [own]).has('onExecute')).toBe(true);
		expect(engineOf([], [own]).has('onParse')).toBe(false);
	});

	test('`createGraxia({ internalPlugins })` wraps the execute function the host set', async () => {
		const host = definePlugin({
			name: 'host',
			enforce: 'post',
			onExecute: ({ setExecuteFn }) =>
				setExecuteFn(() => ({ data: { hello: 'host' } })),
		});
		const own = definePlugin({
			name: 'host',
			onExecute({ executeFn, setExecuteFn }) {
				setExecuteFn(async (args) => ({
					...(await executeFn(args)),
					extensions: { wrapped: true },
				}));
			},
		});
		const graxia = createGraxia({
			schema,
			plugins: [host],
			internalPlugins: [own],
			onUnexpected: false,
		});
		expect(await graxia.execute({ document: '{ hello }' })).toEqual({
			data: { hello: 'host' },
			extensions: { wrapped: true },
		});
	});
});
