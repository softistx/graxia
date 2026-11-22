import {
	definePlugin,
	type ExecutionOutput,
	type GraxiaOptions,
} from '@softistx/graxia';
import type { ExecutionResult } from 'graphql';
import { deferScope } from './defer-scope';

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

/** Whether the output is one result, not a stream of them (`@defer`, a subscription). A copy of core's internal `isSingleResult` (see AGENTS.md, "Deliberate duplication"). */
export function isSingle(output: ExecutionOutput): output is ExecutionResult {
	return !('initialResult' in output) && !(Symbol.asyncIterator in output);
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

/** {@link nullOnCritical} for what an execute function answers; a stream is returned as is. */
export function nullOutputOnCritical(output: ExecutionOutput): ExecutionOutput {
	return isSingle(output) ? nullOnCritical(output) : output;
}

/**
 * Applies {@link nullOnCritical} to what the operation's execute function
 * answers, by wrapping that function: every after-hook, and core's masking
 * after them, read the result the client gets. An internal plugin (see
 * {@link ROUTER_PLUGINS}), so it wraps whatever execute function the host's
 * plugins set. A host plugin that answers from its `onExecute` hook with
 * `setResult` skips execution, and the rule with it.
 */
export const criticalErrors = definePlugin({
	name: 'router:critical-error',
	onExecute({ executeFn, setExecuteFn }) {
		// Read once: the payload's `executeFn` would be this wrapper after `setExecuteFn`.
		setExecuteFn(async (args) => nullOutputOnCritical(await executeFn(args)));
	},
});

/**
 * The plugins `createRouter` adds itself, given to core as `internalPlugins`:
 * they run after every plugin of the host, are not listed in its
 * `setup({ plugins })` and take no name from it.
 */
export const ROUTER_PLUGINS: NonNullable<GraxiaOptions['internalPlugins']> = [
	criticalErrors,
	deferScope,
];
