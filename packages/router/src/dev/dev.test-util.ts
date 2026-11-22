import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { USERS } from '../subgraphs.test-util';

/** A temporary folder holding a users SDL file. */
export interface Fixture {
	readonly dir: string;
	readonly sdl: string;
	write(text: string): Promise<void>;
	remove(): Promise<void>;
}

export async function fixture(): Promise<Fixture> {
	const dir = await mkdtemp(join(tmpdir(), 'graxia-dev-'));
	const sdl = join(dir, 'users.graphql');
	await writeFile(sdl, USERS);
	return {
		dir,
		sdl,
		write: (text) => writeFile(sdl, text),
		remove: () => rm(dir, { recursive: true, force: true }),
	};
}

/** The users SDL with one more field on `User`. */
export const USERS_WITH_EMAIL = USERS.replace(
	'name: String\n}',
	'name: String\n\temail: String\n}',
);

/** The users SDL with a syntax error on its own line. */
export const USERS_BROKEN = `${USERS}\ntype Broken {\n`;

/** One server-sent event, read. */
export interface Sse {
	readonly event: string;
	readonly data: Record<string, unknown>;
}

/** Reads the events of a stream as they come; `next` waits at most `ms`. */
export function readEvents(response: Response): {
	next(ms?: number): Promise<Sse>;
	close(): void;
} {
	const reader = (response.body as ReadableStream<Uint8Array>).getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	return {
		async next(ms = 5000) {
			const deadline = Date.now() + ms;
			for (;;) {
				const end = buffer.indexOf('\n\n');
				if (end >= 0) {
					const raw = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					const event = /^event: (.*)$/m.exec(raw)?.[1];
					const data = /^data: (.*)$/m.exec(raw)?.[1];
					if (event && data)
						return { event, data: JSON.parse(data) as Record<string, unknown> };
					continue;
				}
				const left = deadline - Date.now();
				if (left <= 0) throw new Error(`no event within ${ms} ms`);
				const chunk = await Promise.race([
					reader.read(),
					Bun.sleep(left).then(() => undefined),
				]);
				if (chunk === undefined) throw new Error(`no event within ${ms} ms`);
				if (chunk.done) throw new Error('the stream ended');
				buffer += decoder.decode(chunk.value);
			}
		},
		close: () => void reader.cancel().catch(() => {}),
	};
}

/** The names of the fields of `User`, asked of the router at `url`. */
export async function userFields(url: string): Promise<string[]> {
	const response = await fetch(`${url}graphql`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			query: '{ __type(name: "User") { fields { name } } }',
		}),
	});
	const body = (await response.json()) as {
		data: { __type: { fields: { name: string }[] } };
	};
	return body.data.__type.fields.map((field) => field.name);
}
