import type { DocumentNode } from 'graphql';
import type { PlanContext } from './context';
import { dryPlan, type PlanTarget } from './dry';
import { MIN_SEEN } from './hot';
import { hasLiterals, normalize, planKey } from './key';
import type { PlanStep } from './record';

/** The most background plans waiting at once; a miss past it is not planned (the next one is). */
export const MAX_PENDING = 20;

/** What a plan lookup found. */
export interface Lookup {
	readonly key: string;
	/** The plan in memory, `undefined` for a miss. */
	readonly steps: readonly PlanStep[] | undefined;
	/** On a memory miss: what the shared store holds, answered within its timeout; never rejects. */
	readonly shared: Promise<readonly PlanStep[] | undefined> | undefined;
}

/** Plans `document` without fetching and caches the plan, in the store too. */
export async function planInto(
	ctx: PlanContext,
	target: PlanTarget,
	document: DocumentNode,
	operationName: string | null,
	key: string,
): Promise<void> {
	const record = await dryPlan(target, document, {
		operationName: operationName ?? undefined,
	});
	await ctx.cache.set(key, record.steps, true);
}

/**
 * Plans a missed document in the background, one at a time. It is queued only
 * when it has been seen twice and fewer than `MAX_PENDING` plans wait: a
 * flood of documents is never planned, nor stored.
 */
function schedule(
	ctx: PlanContext,
	target: PlanTarget,
	document: DocumentNode,
	operationName: string | null,
	key: string,
): void {
	if (ctx.pending.has(key) || ctx.pending.size >= MAX_PENDING) return;
	const run = ctx.tail
		.then(() => planInto(ctx, target, document, operationName, key))
		.catch(() => {})
		.finally(() => ctx.pending.delete(key));
	ctx.pending.set(key, run);
	ctx.tail = run;
}

/**
 * Counts the document and reads its plan from memory; for a miss, the store
 * is asked in the background (`shared`), and a plan neither holds is planned
 * once the document has been seen twice. A request never waits for the store.
 */
export async function lookup(
	ctx: PlanContext,
	target: PlanTarget,
	document: DocumentNode,
	operationName: string | null,
): Promise<Lookup> {
	const text = normalize(document);
	const key = planKey(ctx.options.keyPrefix, target.id, text, operationName);
	const seen = ctx.hot.touch(text, operationName, !hasLiterals(document));
	const steps = await ctx.cache.local(key);
	if (steps) return { key, steps, shared: undefined };
	const shared = ctx.cache.shared(key);
	void shared.then((found) => {
		if (!found && seen >= MIN_SEEN)
			schedule(ctx, target, document, operationName, key);
	});
	return { key, steps: undefined, shared };
}
