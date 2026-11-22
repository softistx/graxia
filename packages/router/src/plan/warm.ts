import { parse } from 'graphql';
import type { PlanContext } from './context';
import { checked, MAX_TOKENS, type PlanTarget } from './dry';
import { planKey } from './key';
import { planInto } from './queue';

/** What a warm-up did. */
export interface WarmResult {
	/** How many documents were planned again. */
	readonly planned: number;
}

/** Plans the hottest documents again on `target`, until the warm-up's budget is spent. */
export async function warm(
	ctx: PlanContext,
	target: PlanTarget,
): Promise<WarmResult> {
	const { warmup, keyPrefix } = ctx.options;
	if (!warmup) return { planned: 0 };
	const deadline = Date.now() + warmup.budgetMs;
	void ctx.hot.flush();
	let planned = 0;
	for (const entry of ctx.hot.top(warmup.top)) {
		if (Date.now() >= deadline) break;
		try {
			const document = checked(
				target.schema,
				parse(entry.text, { maxTokens: MAX_TOKENS }),
			);
			const key = planKey(
				keyPrefix,
				target.id,
				entry.text,
				entry.operationName,
			);
			await planInto(ctx, target, document, entry.operationName, key);
			planned += 1;
		} catch {
			// A document the new supergraph no longer accepts is not planned.
		}
	}
	return { planned };
}

/** Learns the hot list the store holds, then warms `target`. */
export async function coldStart(
	ctx: PlanContext,
	target: PlanTarget,
): Promise<WarmResult> {
	await ctx.hot.load();
	return warm(ctx, target);
}
