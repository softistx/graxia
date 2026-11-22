import type { PlanStep } from './record';

const strings = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Whether `value` is the step at position `index` of a plan. */
function isStep(value: unknown, index: number): value is PlanStep {
	if (typeof value !== 'object' || value === null) return false;
	const step = value as Record<string, unknown>;
	return (
		step['index'] === index &&
		(step['kind'] === 'root' || step['kind'] === 'entity') &&
		typeof step['typeName'] === 'string' &&
		typeof step['subgraph'] === 'string' &&
		strings(step['fields']) &&
		strings(step['fetches']) &&
		Array.isArray(step['dependsOn']) &&
		step['dependsOn'].every(
			(at) => Number.isInteger(at) && at >= 0 && at < index,
		)
	);
}

/** The steps when `value` is a plan the router could have written; `undefined` for anything else (a store is not trusted). */
export function stepsOf(value: unknown): readonly PlanStep[] | undefined {
	return Array.isArray(value) && value.every((step, at) => isStep(step, at))
		? (value as PlanStep[])
		: undefined;
}
