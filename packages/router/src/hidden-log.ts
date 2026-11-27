import { createStateKey, type RequestState } from '@softistx/graxia';
import type { SubgraphError } from './errors';

/** Told of each failure the router hides, so it can be reported when no field carries it. */
export type HiddenLog = (hidden: SubgraphError) => void;

/**
 * Where an operation keeps the failures `forwardErrors` hid. The list exists
 * only while `strayReports` watches an operation (see {@link openLog}), so a
 * call made outside one (a subscription's events, a late `@defer` chunk) is
 * not kept.
 */
const HIDDEN_LOG = createStateKey<SubgraphError[] | undefined>(
	'router:hidden-errors',
);

/** The failures a field carried to core, which reports them itself. */
const claimed = new WeakSet<SubgraphError>();

/** Starts keeping the failures hidden in the operation of `state`. */
export function openLog(state: RequestState): void {
	state.set(HIDDEN_LOG, []);
}

/** Stops keeping them and returns those no field carried: core never reports them. */
export function closeLog(state: RequestState): readonly SubgraphError[] {
	const log = state.get(HIDDEN_LOG) ?? [];
	state.set(HIDDEN_LOG, undefined);
	return log.filter((error) => !claimed.has(error));
}

/** Records a failure `forwardErrors` hid, when the operation's log is open. */
export function logHidden(state: RequestState, hidden: SubgraphError): void {
	state.get(HIDDEN_LOG)?.push(hidden);
}

/** Marks a failure a field carries to core: core reports it, not the log. */
export function claim(error: SubgraphError): void {
	claimed.add(error);
}
