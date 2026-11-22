import { createStateKey, type RequestState } from '@softistx/graxia';

/** One step of the plan of an operation: the fields of one type a subgraph answers, and the subgraphs it fetches. */
export interface PlanStep {
	/** The step's position in the plan, from 0, in the order the steps were met. */
	readonly index: number;
	/** `root`: fields of the operation's root type. `entity`: fields of a type another subgraph completes. */
	readonly kind: 'root' | 'entity';
	/** The type the fields belong to: `Query`, `Mutation`, or the entity's type. */
	readonly typeName: string;
	/** A root step: the subgraph that is fetched. An entity step: the subgraph the objects came from. */
	readonly subgraph: string;
	/** The names of the fields the step answers. */
	readonly fields: readonly string[];
	/** The subgraphs the step fetches, in order. */
	readonly fetches: readonly string[];
	/** The steps whose answer this one needs: the latest earlier step that fetched from the subgraph the objects came from. Approximate: stitching plans each object when it meets it. */
	readonly dependsOn: readonly number[];
}

/** One call to a subgraph, as it happened. */
export interface PlanFetch {
	readonly subgraph: string;
	/** `http`, or the transport of a subscription: `sse` or `ws`. */
	readonly transport: string;
	/** When the call started, in milliseconds after the operation's first call. */
	readonly startedAt: number;
	/** How long the call took, in milliseconds. */
	readonly durationMs: number;
	/** `ok`, or `error` for a call that failed or answered errors. */
	readonly status: 'ok' | 'error';
	/** The failure's message, when `status` is `error`. */
	readonly error?: string;
	/** The failure's error code, when it has one (`SUBGRAPH_TIMEOUT`, or the code a subgraph answered). */
	readonly errorCode?: string;
}

/** What `planRecordOf` and `router.explain` return: the plan of an operation and, for a real one, the trace of its calls. */
export interface PlanRecord {
	/** The id of the supergraph the plan was made for. */
	readonly supergraph: string;
	/** The operation's name, `null` for an anonymous one. */
	readonly operationName: string | null;
	/** Whether the plan cache held the plan: `hit`, `miss`, or `off` (disabled, or a dry run with its own variables). */
	readonly cache: 'hit' | 'miss' | 'off';
	/** The steps met so far, in order. */
	readonly steps: readonly PlanStep[];
	/** The calls made so far, in the order they started; none for `router.explain`. */
	readonly fetches: readonly PlanFetch[];
	/** On a cache hit, the whole plan known before the first call; absent otherwise. */
	readonly planned?: readonly PlanStep[];
}

/** What a step is made from. */
export interface StepInput {
	readonly kind: 'root' | 'entity';
	readonly typeName: string;
	readonly subgraph: string;
	readonly fields: readonly string[];
}

/** The plan and trace of one operation, as the executors fill them. */
export class PlanRecorder {
	readonly #steps: PlanStep[] = [];
	readonly #fetches: PlanFetch[] = [];
	#first: number | undefined;
	cache: PlanRecord['cache'] = 'off';
	planned: readonly PlanStep[] | undefined;

	constructor(
		readonly supergraph: string,
		readonly operationName: string | null,
	) {}

	/** Adds a step that fetches `fetches`; its dependency is the latest step that fetched from its source. */
	addStep(input: StepInput, fetches: readonly string[]): void {
		const source = input.kind === 'entity' ? input.subgraph : undefined;
		const from = source
			? this.#steps.findLast((step) => step.fetches.includes(source))
			: undefined;
		this.#steps.push({
			index: this.#steps.length,
			...input,
			fetches,
			dependsOn: from ? [from.index] : [],
		});
	}

	/** Starts timing a call; the returned function ends it. */
	startFetch(
		subgraph: string,
		transport: string,
	): (error?: string, errorCode?: string) => void {
		const now = performance.now();
		this.#first ??= now;
		const startedAt = now - this.#first;
		return (error, errorCode) => {
			this.#fetches.push({
				subgraph,
				transport,
				startedAt,
				durationMs: performance.now() - now,
				status: error === undefined ? 'ok' : 'error',
				...(error === undefined ? {} : { error }),
				...(errorCode === undefined ? {} : { errorCode }),
			});
		};
	}

	/** A copy of the record as it stands, safe to keep. */
	snapshot(): PlanRecord {
		return {
			supergraph: this.supergraph,
			operationName: this.operationName,
			cache: this.cache,
			steps: [...this.#steps],
			fetches: [...this.#fetches],
			...(this.planned ? { planned: this.planned } : {}),
		};
	}
}

/** Where the operation's recorder rides in its state. */
const RECORDER = createStateKey<PlanRecorder>('graxia.router.plan');

/** Opens the record of an operation in its state. */
export function openRecorder(
	state: RequestState,
	supergraph: string,
	operationName: string | null,
): PlanRecorder {
	const recorder = new PlanRecorder(supergraph, operationName);
	state.set(RECORDER, recorder);
	return recorder;
}

/** The operation's recorder, or `undefined` for a state that has none (a subscription). */
export function recorderOf(state: RequestState): PlanRecorder | undefined {
	return state.get(RECORDER);
}

/**
 * The plan record of the operation `state` belongs to, as it stands: the steps
 * and calls so far, and on a cache hit the whole plan. `undefined` for a
 * state without one, such as a subscription's. Read it with the state of a
 * hook that runs inside the operation: `onPlan`, `onSubgraphRequest`,
 * `onSubgraphResponse`, or the after-hook of `onExecute`. `onResponse` gets the
 * request's own state, which holds no record.
 */
export function planRecordOf(state: RequestState): PlanRecord | undefined {
	return state.get(RECORDER)?.snapshot();
}
