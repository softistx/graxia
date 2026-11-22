import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import pkg from '../../package.json' with { type: 'json' };
import { BIN, configText, type Dir, run, tempDir } from './cli.test-util';

let dir: Dir;
beforeAll(async () => {
	dir = await tempDir();
	await dir.write(
		'graxia-router.config.mjs',
		configText(['users', 'products']),
	);
	await dir.write('users-only.mjs', configText(['users']));
	await dir.write(
		'broken.mjs',
		'export default { subgraphs: { a: { url: "nope" } } };\n',
	);
	await dir.write('empty.mjs', 'export default {};\n');
});
afterAll(() => dir.remove());

describe('--help and --version', () => {
	test('--help lists the commands and the exit codes', async () => {
		const { code, stdout } = await run(dir.path, '--help');
		expect(code).toBe(0);
		for (const word of ['start', 'compose', 'check', '--config', 'Exit codes'])
			expect(stdout).toContain(word);
	});

	test('no command prints the help too', async () => {
		expect((await run(dir.path)).stdout).toContain('Usage');
	});

	test('--version prints the package version', async () => {
		const { code, stdout } = await run(dir.path, '--version');
		expect(code).toBe(0);
		expect(stdout.trim()).toBe(pkg.version);
	});
});

describe('a usage or config error exits 2', () => {
	test('an unknown command', async () => {
		const { code, stderr } = await run(dir.path, 'launch');
		expect(code).toBe(2);
		expect(stderr).toContain('unknown command "launch"');
	});

	test('an unknown flag and a flag without value', async () => {
		expect((await run(dir.path, 'check', '--nope')).code).toBe(2);
		expect((await run(dir.path, 'compose', '--out')).code).toBe(2);
	});

	test('a config that names its key path', async () => {
		const { code, stderr } = await run(
			dir.path,
			'check',
			'--config',
			'broken.mjs',
		);
		expect(code).toBe(2);
		expect(stderr).toContain(
			'router config: subgraphs.a.url must be an absolute http(s) URL',
		);
	});

	test('a config without a source', async () => {
		const { code, stderr } = await run(
			dir.path,
			'check',
			'--config',
			'empty.mjs',
		);
		expect(code).toBe(2);
		expect(stderr).toContain('needs a supergraph');
	});

	test('a missing --config file, and no config file in the directory', async () => {
		const missing = await run(dir.path, 'check', '--config', 'absent.mjs');
		expect(missing.code).toBe(2);
		expect(missing.stderr).toContain('does not exist');
		const bare = await tempDir();
		try {
			const none = await run(bare.path, 'check');
			expect(none.code).toBe(2);
			expect(none.stderr).toContain('graxia-router.config.ts');
		} finally {
			await bare.remove();
		}
	});
});

describe('check', () => {
	test('a valid config composes and exits 0, finding the config in the cwd', async () => {
		const { code, stdout } = await run(dir.path, 'check');
		expect(code).toBe(0);
		expect(stdout).toContain('config ok');
	});

	test('a composition failure exits 1 with the errors', async () => {
		const clash = await tempDir();
		try {
			const same = JSON.parse(
				configText(['users']).slice('export default '.length, -2),
			);
			same.subgraphs.accounts = same.subgraphs.users;
			await clash.write(
				'graxia-router.config.mjs',
				`export default ${JSON.stringify(same)};\n`,
			);
			const { code, stderr } = await run(clash.path, 'check');
			expect(code).toBe(1);
			expect(stderr.length).toBeGreaterThan(0);
		} finally {
			await clash.remove();
		}
	});
});

describe('compose', () => {
	test('prints the supergraph SDL to stdout', async () => {
		const { code, stdout } = await run(dir.path, 'compose');
		expect(code).toBe(0);
		expect(stdout).toContain('join__Graph');
	});

	test('--out writes it to a file and prints nothing on stdout', async () => {
		const { code, stdout } = await run(
			dir.path,
			'compose',
			'--out',
			'super.graphql',
		);
		expect(code).toBe(0);
		expect(stdout).toBe('');
		expect(await readFile(`${dir.path}/super.graphql`, 'utf8')).toContain(
			'join__Graph',
		);
	});

	test('--check exits 0 against an identical supergraph', async () => {
		const { code, stderr } = await run(
			dir.path,
			'compose',
			'--out',
			'next.graphql',
			'--check',
			'super.graphql',
		);
		expect(code).toBe(0);
		expect(stderr).toContain('no breaking change');
	});

	test('--check exits 1 and prints the changes on a breaking change', async () => {
		const { code, stderr } = await run(
			dir.path,
			'compose',
			'--config',
			'users-only.mjs',
			'--check',
			'super.graphql',
		);
		expect(code).toBe(1);
		expect(stderr).toContain('BREAKING');
		expect(stderr).toContain('Fix:');
	});

	test('--check with a missing previous file exits 2', async () => {
		const { code } = await run(
			dir.path,
			'compose',
			'--check',
			'absent.graphql',
		);
		expect(code).toBe(2);
	});
});

describe('start', () => {
	test('serves with its probes, then SIGTERM drains and exits 0', async () => {
		await dir.write(
			'start.mjs',
			configText(['users'], { server: { port: 0, hostname: '127.0.0.1' } }),
		);
		const child = Bun.spawn(['bun', BIN, 'start', '--config', 'start.mjs'], {
			cwd: dir.path,
			stdout: 'pipe',
			stderr: 'pipe',
		});
		const reader = child.stdout.getReader();
		let seen = '';
		while (!seen.includes('\n')) {
			const { value, done } = await reader.read();
			if (done) break;
			seen += new TextDecoder().decode(value);
		}
		const url = /listening on (\S+)/.exec(seen)?.[1];
		expect(url).toBeString();
		expect((await fetch(`${url}healthz`)).status).toBe(200);
		let status = 0;
		for (let at = 0; at < 100 && status !== 200; at++) {
			status = (await fetch(`${url}readyz`)).status;
			if (status !== 200) await Bun.sleep(50);
		}
		expect(status).toBe(200);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
		expect(await new Response(child.stderr).text()).toContain(
			'graxia-router stopped',
		);
	});
});
