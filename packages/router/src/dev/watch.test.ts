import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GraxiaConfigError } from '@softistx/graxia';
import { watchPaths } from './watch';

const folders: string[] = [];
const stops: (() => void)[] = [];
afterEach(async () => {
	for (const stop of stops.splice(0)) stop();
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

async function folder(): Promise<string> {
	const path = await mkdtemp(join(tmpdir(), 'graxia-watch-'));
	folders.push(path);
	return path;
}

/**
 * Runs `act` until `done` holds, at most 15 s. The watcher may not be armed
 * when the first write lands (FSEvents starts late), so the write is repeated
 * until the event shows; never a fixed sleep.
 */
async function until(
	done: () => boolean,
	act: () => Promise<void>,
): Promise<void> {
	const deadline = Date.now() + 15_000;
	while (!done() && Date.now() < deadline) {
		await act();
		for (let at = 0; at < 10 && !done(); at++) await Bun.sleep(50);
	}
	if (!done()) throw new Error('no change within 15 s');
}

describe('watchPaths', () => {
	test('a burst of writes to a file is one call after the debounce', async () => {
		const dir = await folder();
		const file = join(dir, 'a.graphql');
		await writeFile(file, 'a');
		let calls = 0;
		stops.push(
			watchPaths(
				[file],
				80,
				() => void calls++,
				() => {},
			),
		);
		await until(
			() => calls > 0,
			async () => {
				for (const text of ['b', 'c', 'd']) await writeFile(file, text);
			},
		);
		await Bun.sleep(300);
		expect(calls).toBe(1);
	});

	test('a file created in a watched directory counts', async () => {
		const dir = await folder();
		let calls = 0;
		stops.push(
			watchPaths(
				[dir],
				30,
				() => void calls++,
				() => {},
			),
		);
		let n = 0;
		await until(
			() => calls > 0,
			() => writeFile(join(dir, `new-${n++}.graphql`), 'x'),
		);
		expect(calls).toBeGreaterThan(0);
	});

	test('nothing is called after stop', async () => {
		const dir = await folder();
		let calls = 0;
		const stop = watchPaths(
			[dir],
			30,
			() => void calls++,
			() => {},
		);
		stop();
		await writeFile(join(dir, 'late.graphql'), 'x');
		await Bun.sleep(250);
		expect(calls).toBe(0);
	});

	test('a path whose directory is missing is refused with a fix', () => {
		expect(() =>
			watchPaths(
				['/nonexistent-graxia/dir/x.graphql'],
				10,
				() => {},
				() => {},
			),
		).toThrow(GraxiaConfigError);
	});
});
