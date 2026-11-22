import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { USERS } from '../subgraphs.test-util';

/** A `users` subgraph that answers `{ me { name } }` with its label: the version of a supergraph a test tells apart. */
export interface Version {
	readonly label: string;
	readonly sdl: string;
	/** Requests answered after `hold()` release them. */
	hold(): () => void;
	stop(): Promise<void>;
}

/** Starts a subgraph named `label` and composes a supergraph over it. */
export async function startVersion(label: string): Promise<Version> {
	let gate: Promise<void> | undefined;
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch() {
			if (gate) await gate;
			return Response.json({ data: { me: { name: label } } });
		},
	});
	const composed = await composeSupergraph([
		{
			name: 'users',
			url: `http://127.0.0.1:${server.port}/graphql`,
			typeDefs: USERS,
		},
	]);
	if (!composed.ok) throw new Error('The version does not compose.');
	return {
		label,
		sdl: composed.supergraphSdl,
		hold() {
			const { promise, resolve } = Promise.withResolvers<void>();
			gate = promise;
			return () => {
				gate = undefined;
				resolve();
			};
		},
		stop: () => server.stop(true),
	};
}

/** A directory with a supergraph file that a test replaces the way a deploy does: in one step. */
export async function supergraphFile(first: string) {
	const dir = await mkdtemp(join(tmpdir(), 'graxia-supergraph-'));
	const file = join(dir, 'supergraph.graphql');
	await writeFile(file, first);
	return {
		file,
		async replace(sdl: string) {
			const next = `${file}.next`;
			await writeFile(next, sdl);
			await rename(next, file);
		},
		remove: () => rm(dir, { recursive: true, force: true }),
	};
}

export const ME = '{ me { name } }';

/** The name `{ me { name } }` answers at `router`, or the status of a failed request. */
export async function whoAnswers(router: {
	fetch(request: Request): Response | Promise<Response>;
}): Promise<string> {
	const response = await router.fetch(
		new Request('http://router.local/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: ME }),
		}),
	);
	const body = (await response.json()) as { data?: { me?: { name?: string } } };
	return body.data?.me?.name ?? `failed ${response.status}`;
}

/** Waits until `check` holds, polling every 10 ms, for at most `ms`. */
export async function until(check: () => boolean, ms = 3_000): Promise<void> {
	const end = Date.now() + ms;
	while (!check()) {
		if (Date.now() > end) throw new Error('until: timed out');
		await Bun.sleep(10);
	}
}
