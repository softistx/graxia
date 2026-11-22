import { type DocumentNode, getOperationAST } from 'graphql';
import type { PlanContext } from './context';
import { checked, type DryOptions, dryPlan, type PlanTarget } from './dry';
import { MIN_SEEN } from './hot';
import { normalize, planKey } from './key';
import type { PlanRecord } from './record';

/** What `router.explain` is asked: the document and, as for a request, its variables and operation name. */
export interface ExplainInput extends DryOptions {
	/** The document, as text or parsed. */
	readonly document: string | DocumentNode;
}

/** The plan of a document, without fetching anything. */
export async function explain(
	ctx: PlanContext | undefined,
	target: PlanTarget,
	input: ExplainInput,
): Promise<PlanRecord> {
	const document = checked(target.schema, input.document);
	if (!ctx) return dryPlan(target, document, input);
	const operation = getOperationAST(document, input.operationName);
	const operationName = operation?.name?.value ?? null;
	const useCache = input.variables === undefined;
	const text = normalize(document);
	const key = planKey(ctx.options.keyPrefix, target.id, text, operationName);
	const hit = useCache ? await ctx.cache.get(key) : undefined;
	if (hit)
		return {
			supergraph: target.id,
			operationName,
			cache: 'hit',
			steps: hit,
			fetches: [],
		};
	const record = await dryPlan(target, document, input);
	// Kept in memory; shared only for a document the router has served twice.
	if (useCache)
		await ctx.cache.set(
			key,
			record.steps,
			ctx.hot.seen(text, operationName) >= MIN_SEEN,
		);
	return { ...record, cache: useCache ? 'miss' : 'off' };
}
