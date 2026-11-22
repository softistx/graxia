import type { Graxia, GraxiaSocketData } from '@softistx/graxia';
import type { Generation } from '../generation';
import { createDrain, type Drain } from './drain';

/** Responses whose body outlives the call that returned them: the generation is busy until they end. */
const STREAMED = /^(text\/event-stream|multipart\/)/i;

/** Where a router made by `createRouter` gives the generation it serves now, for `routerMcp`: a symbol, so it is not public API. */
export const ACTIVE_GENERATION = Symbol.for('graxia.router.activeGeneration');

/** A generation being served, and what runs on it. */
export interface Active<HostCtx extends object> {
	readonly generation: Generation<HostCtx>;
	readonly graxia: Graxia<HostCtx>;
	readonly drain: Drain;
	/** `graxia.fetch`, counted until the response (or its stream) is over. */
	fetch: Graxia<HostCtx>['fetch'];
	/** `graxia.execute`, counted until it settles. */
	execute: Graxia<HostCtx>['execute'];
}

/** `response` with its body read through `end`, called when the body is over or cancelled. */
function endWithBody(response: Response, end: () => void): Response {
	if (!response.body) {
		end();
		return response;
	}
	const reader = response.body.getReader();
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const chunk = await reader.read();
				if (chunk.done) {
					end();
					controller.close();
				} else controller.enqueue(chunk.value);
			} catch (error) {
				end();
				controller.error(error);
			}
		},
		cancel(reason) {
			end();
			return reader.cancel(reason);
		},
	});
	return new Response(body, response);
}

/** Wraps a generation so that its drain knows what runs on it. */
export function activate<HostCtx extends object>(
	generation: Generation<HostCtx>,
): Active<HostCtx> {
	const { graxia } = generation;
	const drain = createDrain();
	return {
		generation,
		graxia,
		drain,
		fetch: async (...args) => {
			const end = drain.enter();
			try {
				const response = await graxia.fetch(...args);
				if (STREAMED.test(response.headers.get('content-type') ?? ''))
					return endWithBody(response, end);
				end();
				return response;
			} catch (error) {
				end();
				throw error;
			}
		},
		execute: async (args) => {
			const end = drain.enter();
			try {
				return await graxia.execute(args);
			} finally {
				end();
			}
		},
	};
}

/** The socket handler of `graxia`, as the router calls it. */
export type SocketHandler = Bun.WebSocketHandler<GraxiaSocketData>;
