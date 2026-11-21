import { definePlugin, type ExecutionOutput } from '@softistx/graxia';
import type { ExecutionResult } from 'graphql';

/**
 * The extension stitching sets to `true` on an error that leaves the whole
 * operation without an answer: a field no subgraph can resolve
 * (`@graphql-tools/federation`), a subgraph request left with nothing to
 * select (`@graphql-tools/delegate`). Its name is the `CRITICAL_ERROR`
 * constant of `@graphql-tools/executor`, whose `execute` answers
 * `data: null` for it; graphql's own `execute`, which the router runs, nulls
 * only the field.
 */
export const CRITICAL_ERROR = 'CRITICAL_ERROR';

/** Whether the output is one result, not a stream of them (`@defer`, a subscription). */
function isSingle(
	output: ExecutionOutput | undefined,
): output is ExecutionResult {
	return (
		output !== undefined &&
		!('initialResult' in output) &&
		!(Symbol.asyncIterator in output)
	);
}

/**
 * The result with `data: null` when one of its errors carries
 * `extensions.CRITICAL_ERROR === true`; the errors are kept, all of them.
 * Any other result is returned as is.
 */
export function nullOnCritical(result: ExecutionResult): ExecutionResult {
	if (result.data == null) return result;
	const critical = result.errors?.some(
		(error) => error.extensions?.[CRITICAL_ERROR] === true,
	);
	return critical ? { ...result, data: null } : result;
}

/**
 * Applies {@link nullOnCritical} to what an operation answers, before core
 * masks the errors: the rule does not depend on what masking leaves of them.
 * Last in the plugin order, so its after-hook runs first and a host plugin
 * whose own after-hook replaces the result has the last word. Core hands
 * every after-hook the result as executed, so a host's after-hook still
 * reads the data the rule nulls.
 */
export const criticalErrors = definePlugin({
	name: 'router:critical-error',
	enforce: 'post',
	onExecute:
		() =>
		({ result, setResult }) => {
			if (!isSingle(result)) return;
			const out = nullOnCritical(result);
			if (out !== result) setResult(out);
		},
});
