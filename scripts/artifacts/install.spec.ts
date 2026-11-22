import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeProbeBunfig } from './install';
import { ROOT } from './packages';

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

describe('writeProbeBunfig', () => {
	test('puts the repository bunfig.toml, with its @softistx read scope, in the probe', async () => {
		const workdir = mkdtempSync(join(tmpdir(), 'probe-'));
		dirs.push(workdir);
		await writeProbeBunfig(workdir);
		const written = readFileSync(join(workdir, 'bunfig.toml'), 'utf8');
		expect(written).toBe(readFileSync(join(ROOT, 'bunfig.toml'), 'utf8'));
		expect(written).toContain('"@softistx"');
		expect(written).toContain('$NPM_SOFTISTX_READ_TOKEN');
	});
});
