import type { Resolvers } from '@softistx/graxia';
import {
	type DefinitionNode,
	type DocumentNode,
	Kind,
	OperationTypeNode,
	parse,
	print,
} from 'graphql';
import type { FederationLink } from './link';
import { localCostDefinitions } from './local-cost';

/** The name of the query root type: the schema definition's, or `Query`. */
export function queryTypeName(document: DocumentNode): string {
	for (const definition of document.definitions) {
		if (
			definition.kind !== Kind.SCHEMA_DEFINITION &&
			definition.kind !== Kind.SCHEMA_EXTENSION
		) {
			continue;
		}
		const query = definition.operationTypes?.find(
			({ operation }) => operation === OperationTypeNode.QUERY,
		);
		if (query) return query.type.name.value;
	}
	return 'Query';
}

/**
 * `scalar _Any`, `type _Service { sdl: String! }` and `_service: _Service!` on
 * the query root, each only when the document does not declare it. A document
 * without a query type gets one, so a subgraph of mutations only still builds.
 */
export function serviceDefinitions(
	document: DocumentNode,
	query: string,
): readonly DefinitionNode[] {
	const types = new Set<string>();
	let hasField = false;
	for (const definition of document.definitions) {
		if (
			definition.kind === Kind.OBJECT_TYPE_DEFINITION ||
			definition.kind === Kind.SCALAR_TYPE_DEFINITION
		) {
			types.add(definition.name.value);
		}
		if (
			(definition.kind === Kind.OBJECT_TYPE_DEFINITION ||
				definition.kind === Kind.OBJECT_TYPE_EXTENSION) &&
			definition.name.value === query
		) {
			hasField ||= (definition.fields ?? []).some(
				(field) => field.name.value === '_service',
			);
		}
	}
	const sdl = [
		types.has('_Any') ? '' : 'scalar _Any',
		types.has('_Service') ? '' : 'type _Service { sdl: String! }',
		hasField
			? ''
			: `${types.has(query) ? 'extend ' : ''}type ${query} { _service: _Service! }`,
	]
		.join('\n')
		.trim();
	return sdl ? parse(sdl, { noLocation: true }).definitions : [];
}

/** The resolver of `_service`, answering the given SDL. */
export function serviceResolvers(
	query: string,
	sdl: string,
): Resolvers<unknown> {
	return { [query]: { _service: () => ({ sdl }) } };
}

/**
 * The SDL a composer reads from `_service { sdl }`: the print of the document
 * as written, with its `@link` and every directive application (`printSchema`
 * would drop them), followed by the definitions of graxia's own `@cost` and
 * `@listSize` when the document applies them without importing them.
 */
export function printSubgraphSdl(
	document: DocumentNode,
	link: FederationLink,
): string {
	const local = localCostDefinitions(document, link);
	return print(
		local.length === 0
			? document
			: { ...document, definitions: [...document.definitions, ...local] },
	);
}
