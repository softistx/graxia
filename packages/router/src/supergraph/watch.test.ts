import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchFile } from './watch';

test('several writes within the debounce are one change, and another file is not one', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'graxia-watch-'));
	const file = join(dir, 'supergraph.graphql');
	await writeFile(file, 'a');
	let changes = 0;
	const stop = watchFile(
		file,
		150,
		() => changes++,
		() => {},
	);
	// The watcher may not be armed when the first write lands (FSEvents starts
	// late): repeat the burst until the change shows, then check it stays one.
	const deadline = Date.now() + 15_000;
	while (changes === 0 && Date.now() < deadline) {
		for (const text of ['b', 'c', 'd', 'e']) await writeFile(file, text);
		await writeFile(join(dir, 'other.txt'), 'x');
		for (let at = 0; at < 10 && changes === 0; at++) await Bun.sleep(50);
	}
	expect(changes).toBe(1);
	await Bun.sleep(500);
	expect(changes).toBe(1);
	stop();
	await writeFile(file, 'f');
	await Bun.sleep(300);
	expect(changes).toBe(1);
	await rm(dir, { recursive: true });
});
