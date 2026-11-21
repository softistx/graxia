import {
	BreakingChangeType,
	DangerousChangeType,
	findSchemaChanges,
	type SchemaChange,
	type Source,
	specifiedScalarTypes,
} from 'graphql';
import { apiSchemaFromSupergraph } from './api-schema';
import { changeFixFor } from './check-fixes';
import type {
	ApiSchemaResult,
	SupergraphChange,
	SupergraphChangeSeverity,
	SupergraphCheckError,
	SupergraphCheckResult,
} from './types';

/** graphql's own classes; a type it adds later, in none of the two, is safe. */
function severityOf(type: string): SupergraphChangeSeverity {
	if (Object.hasOwn(BreakingChangeType, type)) return 'breaking';
	if (Object.hasOwn(DangerousChangeType, type)) return 'dangerous';
	return 'safe';
}

/**
 * What graphql says of a standard scalar (`Int`, `Float`…) that enters or
 * leaves the schema. graphql keeps one only while a field or an argument uses
 * it, so these two only repeat the change that used it, which is listed too.
 */
const STANDARD_SCALAR_NOISE: ReadonlySet<string> = new Set(
	specifiedScalarTypes.flatMap(({ name }) => [
		`Standard scalar ${name} was removed because it is not referenced anymore.`,
		`${name} was added.`,
	]),
);

function isNoise({ type, description }: SchemaChange): boolean {
	return (
		(type === 'TYPE_REMOVED' || type === 'TYPE_ADDED') &&
		STANDARD_SCALAR_NOISE.has(description)
	);
}

function toChange({ type, description }: SchemaChange): SupergraphChange {
	return {
		severity: severityOf(type),
		type,
		message: description,
		fix: changeFixFor(type),
	};
}

function errorsOf(
	result: ApiSchemaResult,
	supergraph: SupergraphCheckError['supergraph'],
): readonly SupergraphCheckError[] {
	return (result.errors ?? []).map((error) => ({ ...error, supergraph }));
}

/**
 * Compares a supergraph with the one it replaces, as a client of the router
 * sees them: each is reduced to its API schema (`apiSchemaFromSupergraph`),
 * so moving a field between subgraphs changes nothing, and hiding one with
 * `@inaccessible` is a removal. The two are compared with graphql's
 * `findSchemaChanges`. A standard scalar (`Int`, `Float`…) that nothing uses
 * any more, or that is used for the first time, is not listed: the change
 * that used it is.
 *
 * Each change has a `severity` (`breaking`, `dangerous` or `safe`), graphql's
 * `type` and `message`, and a `fix`. `ok: true` says the comparison ran: the
 * next supergraph can replace the previous one when `breaking` is empty.
 *
 * An SDL that does not parse, or is not a schema, does not throw: `ok` is
 * `false` and each error names its `supergraph` (`previous` or `next`).
 *
 * @example
 * const check = checkSupergraph(
 *   await Bun.file('supergraph.graphql').text(),
 *   result.supergraphSdl,
 * );
 * if (!check.ok) throw new Error(check.errors[0]?.message);
 * for (const { type, message, fix } of check.breaking) {
 *   console.error(`${type}: ${message}\n  Fix: ${fix}`);
 * }
 * if (check.breaking.length > 0) process.exit(1);
 */
export function checkSupergraph(
	previousSdl: string | Source,
	nextSdl: string | Source,
): SupergraphCheckResult {
	const previous = apiSchemaFromSupergraph(previousSdl);
	const next = apiSchemaFromSupergraph(nextSdl);
	if (!previous.ok || !next.ok) {
		return {
			ok: false,
			errors: [...errorsOf(previous, 'previous'), ...errorsOf(next, 'next')],
		};
	}
	const changes = findSchemaChanges(previous.schema, next.schema)
		.filter((change) => !isNoise(change))
		.map(toChange);
	const of = (severity: SupergraphChangeSeverity) =>
		changes.filter((change) => change.severity === severity);
	return {
		ok: true,
		changes,
		breaking: of('breaking'),
		dangerous: of('dangerous'),
		safe: of('safe'),
	};
}
