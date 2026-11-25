import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ROOT } from './package-docs';

/**
 * The codegen fixtures commit their `generated.ts`. A codegen bump or an edit
 * to a `schema.graphql` leaves it stale, and the type specs then test an old
 * output. `graphql-codegen --check` fails when the committed file differs.
 * Regenerate with `bun run codegen:fixture` in the package.
 */
const PACKAGES = ['core', 'federation'];

describe('the committed codegen fixtures', () => {
	for (const name of PACKAGES) {
		test(`packages/${name} generated.ts is up to date`, async () => {
			const proc = Bun.spawn(['bun', 'run', 'codegen:fixture:check'], {
				cwd: join(ROOT, 'packages', name),
				stdout: 'pipe',
				stderr: 'pipe',
			});
			const [out, err, code] = await Promise.all([
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text(),
				proc.exited,
			]);
			expect(code, `${out}\n${err}`).toBe(0);
		}, 60_000);
	}
});
