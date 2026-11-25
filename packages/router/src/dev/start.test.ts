import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { relative } from 'node:path';
import type { Io } from '../cli/io';
import type { RouterConfig } from '../config/define';
import {
	type Fixture,
	fixture,
	readEvents,
	USERS_BROKEN,
	USERS_WITH_EMAIL,
	userFields,
} from './dev.test-util';
import { type Dev, startDev } from './start';

let fx: Fixture;
let dev: Dev | undefined;
let lines: string[];
const io: Io = {
	out: (text) => void lines.push(text),
	err: (text) => void lines.push(text),
};

beforeEach(async () => {
	fx = await fixture();
	lines = [];
});
afterEach(async () => {
	await dev?.stop();
	dev = undefined;
	await fx.remove();
});

function config(more: RouterConfig['dev'] = {}): RouterConfig {
	return {
		subgraphs: { users: { url: 'http://127.0.0.1:1/graphql' } },
		dev: { sdl: { users: fx.sdl }, debounceMs: 20, ...more },
	};
}

const start = async (more?: RouterConfig['dev']) =>
	(dev = await startDev(
		config(more),
		{ port: 0, hostname: '127.0.0.1' },
		io,
		new AbortController().signal,
	));

describe('startDev', () => {
	test('an edit to the SDL is served after the debounce', async () => {
		const running = await start();
		expect(await userFields(running.url)).not.toContain('email');
		await fx.write(USERS_WITH_EMAIL);
		for (let at = 0; at < 100; at++) {
			if ((await userFields(running.url)).includes('email')) break;
			await Bun.sleep(50);
		}
		expect(await userFields(running.url)).toContain('email');
	});

	test('a broken SDL keeps the old supergraph and the stream carries file, line and message; a fix is recovered', async () => {
		const running = await start();
		const events = readEvents(await fetch(`${running.url}__graxia/dev/events`));
		try {
			expect((await events.next()).event).toBe('status');
			// The watcher may not be armed yet (FSEvents starts late): write
			// again until the failure shows, never a fixed sleep.
			const deadline = Date.now() + 15_000;
			let failed: Awaited<ReturnType<typeof events.next>> | undefined;
			while (failed === undefined && Date.now() < deadline) {
				await fx.write(USERS_BROKEN);
				failed = await events.next(1000).catch(() => undefined);
			}
			if (failed === undefined) throw new Error('no error event in 15 s');
			expect(failed.event).toBe('error');
			const [first] = failed.data['errors'] as {
				file: string;
				line: number;
				message: string;
				fix: string;
			}[];
			expect(first?.file).toBe(relative(process.cwd(), fx.sdl));
			expect(first?.line).toBeGreaterThan(0);
			expect(first?.message).toBeTruthy();
			expect(first?.fix).toBeTruthy();
			expect(await userFields(running.url)).toContain('name');
			expect(lines.join('\n')).toContain(
				'the last good supergraph keeps serving',
			);
			await fx.write(USERS_WITH_EMAIL);
			let next = await events.next();
			// A rewrite of the broken file may have queued more error events.
			while (next.event === 'error') next = await events.next();
			expect(next.event).toBe('recovered');
			expect(await userFields(running.url)).toContain('email');
		} finally {
			events.close();
		}
	});

	test('a new client reads the error status of the last failure', async () => {
		const running = await start();
		await fx.write(USERS_BROKEN);
		await running.recompose();
		const events = readEvents(await fetch(`${running.url}__graxia/dev/events`));
		try {
			const status = await events.next();
			expect(status.event).toBe('status');
			expect(status.data['state']).toBe('error');
		} finally {
			events.close();
		}
	});

	test('events: false serves no stream, and a custom path moves it', async () => {
		const off = await start({ events: false });
		expect(off.eventsPath).toBeUndefined();
		expect((await fetch(`${off.url}__graxia/dev/events`)).status).not.toBe(200);
		await off.stop();
		const moved = await start({ events: '/__dev' });
		const response = await fetch(`${moved.url}__dev`);
		expect(response.headers.get('content-type')).toBe('text/event-stream');
		await response.body?.cancel();
	});

	test('watch: false does not recompose on a change', async () => {
		const running = await start({ watch: false });
		await fx.write(USERS_WITH_EMAIL);
		await Bun.sleep(400);
		expect(await userFields(running.url)).not.toContain('email');
		await running.recompose();
		expect(await userFields(running.url)).toContain('email');
	});

	test('the stream stays open past Bun idle timeout of 10 s', async () => {
		const running = await start();
		const events = readEvents(await fetch(`${running.url}__graxia/dev/events`));
		try {
			expect((await events.next()).event).toBe('status');
			await Bun.sleep(11_000);
			await fx.write(USERS_WITH_EMAIL);
			expect((await events.next(5000)).event).toBe('reloaded');
		} finally {
			events.close();
		}
	}, 30_000);

	test('stopping during a recomposition leaves no temporary folder', async () => {
		const before = (await readdir(tmpdir())).filter((n) =>
			n.startsWith('graxia-router-dev-'),
		);
		const running = await start();
		await fx.write(USERS_WITH_EMAIL);
		void running.recompose();
		await running.stop();
		dev = undefined;
		const after = (await readdir(tmpdir())).filter((n) =>
			n.startsWith('graxia-router-dev-'),
		);
		expect(after.filter((n) => !before.includes(n))).toEqual([]);
	});

	test('listens on loopback when server.hostname is unset', async () => {
		dev = await startDev(
			config(),
			{ port: 0 },
			io,
			new AbortController().signal,
		);
		expect(new URL(dev.url).hostname).toBe('127.0.0.1');
	});

	test('a first composition that fails stops dev with the error', async () => {
		await fx.write(USERS_BROKEN);
		await expect(start()).rejects.toThrow(/first composition failed/);
	});

	test('a config without subgraphs is refused', async () => {
		await expect(
			startDev(
				{ supergraph: 'type Query { a: Int }' },
				{ port: 0 },
				io,
				new AbortController().signal,
			),
		).rejects.toThrow(/dev needs the subgraphs option/);
	});
});
