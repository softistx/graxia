import type { Fetcher } from '@graphiql/toolkit';

/** The request header that asks the router for `extensions.queryPlan`. */
export const EXPLAIN_HEADER = 'x-graxia-explain';

/** One field of the operation and the subgraphs that answered it. */
export interface PlanField {
	readonly type: string;
	readonly field: string;
	readonly subgraphs: readonly string[];
	readonly step: number;
}

/** One call to a subgraph, in start order. */
export interface PlanCall {
	readonly order: number;
	readonly subgraph: string;
	readonly transport: string;
	readonly startMs: number;
	readonly durationMs: number;
	readonly status: 'ok' | 'error';
	readonly error?: string;
}

/** What `extensions.queryPlan` holds (the router's `QueryPlan`). */
export interface QueryPlan {
	readonly operationName: string | null;
	readonly cache: string;
	readonly fields: readonly PlanField[];
	readonly fetches: readonly PlanCall[];
	readonly totalMs: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): string[] | undefined =>
	Array.isArray(value) && value.every((item) => typeof item === 'string')
		? value
		: undefined;

function fieldOf(value: unknown): PlanField | undefined {
	if (!isRecord(value)) return undefined;
	const { type, field, step } = value;
	const subgraphs = strings(value['subgraphs']);
	return typeof type === 'string' &&
		typeof field === 'string' &&
		typeof step === 'number' &&
		subgraphs
		? { type, field, subgraphs, step }
		: undefined;
}

function callOf(value: unknown): PlanCall | undefined {
	if (!isRecord(value)) return undefined;
	const { order, subgraph, transport, startMs, durationMs, status, error } =
		value;
	return typeof order === 'number' &&
		typeof subgraph === 'string' &&
		typeof transport === 'string' &&
		typeof startMs === 'number' &&
		typeof durationMs === 'number' &&
		(status === 'ok' || status === 'error')
		? {
				order,
				subgraph,
				transport,
				startMs,
				durationMs,
				status,
				...(typeof error === 'string' ? { error } : {}),
			}
		: undefined;
}

function allOf<T>(
	items: unknown,
	read: (item: unknown) => T | undefined,
): T[] | undefined {
	if (!Array.isArray(items)) return undefined;
	const read_ = items.map(read);
	return read_.every((item) => item !== undefined) ? (read_ as T[]) : undefined;
}

/** Reads a `queryPlan` extension; `undefined` for anything that is not one. */
export function parseQueryPlan(value: unknown): QueryPlan | undefined {
	if (!isRecord(value)) return undefined;
	const fields = allOf(value['fields'], fieldOf);
	const fetches = allOf(value['fetches'], callOf);
	const { operationName, cache, totalMs } = value;
	if (!fields || !fetches || typeof totalMs !== 'number') return undefined;
	return {
		operationName: typeof operationName === 'string' ? operationName : null,
		cache: typeof cache === 'string' ? cache : 'off',
		fields,
		fetches,
		totalMs,
	};
}

/** The plan in a GraphQL response, `undefined` when the response has none. */
export function planOf(result: unknown): QueryPlan | undefined {
	if (!isRecord(result) || !isRecord(result['extensions'])) return undefined;
	return parseQueryPlan(result['extensions']['queryPlan']);
}

/** What the Explain tab shows: nothing run yet, a response without a plan, or the plan. */
export type PlanState =
	| { readonly kind: 'idle' }
	| { readonly kind: 'none' }
	| { readonly kind: 'plan'; readonly plan: QueryPlan };

/** The last response's plan, shared between the fetcher and the tab. */
export interface PlanStore {
	get(): PlanState;
	set(result: unknown): void;
	subscribe(listener: () => void): () => void;
}

export function createPlanStore(): PlanStore {
	let state: PlanState = { kind: 'idle' };
	const listeners = new Set<() => void>();
	return {
		get: () => state,
		set(result) {
			const plan = planOf(result);
			state = plan ? { kind: 'plan', plan } : { kind: 'none' };
			for (const listener of listeners) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
	};
}

const isPromise = (value: unknown): value is Promise<unknown> =>
	typeof (value as { then?: unknown })?.then === 'function';

/**
 * Wraps a fetcher: each request sends `x-graxia-explain: 1`, and the single
 * response it gets back goes to `store`. A streamed answer (a subscription,
 * `@defer`) passes through untouched.
 */
export function explainFetcher(fetcher: Fetcher, store: PlanStore): Fetcher {
	return (params, options) => {
		const returned = fetcher(params, {
			...options,
			headers: { ...options?.headers, [EXPLAIN_HEADER]: '1' },
		});
		if (!isPromise(returned)) return returned;
		return returned.then((result) => {
			if (isRecord(result)) store.set(result);
			return result;
		}) as ReturnType<Fetcher>;
	};
}
