import {
	type DocumentNode,
	type FragmentDefinitionNode,
	Kind,
	OperationTypeNode,
	type SelectionSetNode,
} from 'graphql';

/** The query root fields only a router calls. */
const FEDERATION_FIELDS: ReadonlySet<string> = new Set([
	'_entities',
	'_service',
]);

/**
 * Whether a query operation of the document selects `_entities` or
 * `_service` at its root, directly or through a fragment. Every query of the
 * document counts, whichever `operationName` picks, and so does a selection
 * a `@skip` would drop.
 */
export function selectsFederationField(document: DocumentNode): boolean {
	const fragments = new Map<string, FragmentDefinitionNode>();
	for (const definition of document.definitions) {
		if (definition.kind === Kind.FRAGMENT_DEFINITION) {
			fragments.set(definition.name.value, definition);
		}
	}
	const visited = new Set<string>();
	const selects = (set: SelectionSetNode): boolean =>
		set.selections.some((selection) => {
			if (selection.kind === Kind.FIELD) {
				return FEDERATION_FIELDS.has(selection.name.value);
			}
			if (selection.kind === Kind.INLINE_FRAGMENT) {
				return selects(selection.selectionSet);
			}
			const name = selection.name.value;
			const fragment = fragments.get(name);
			if (!fragment || visited.has(name)) return false;
			visited.add(name);
			return selects(fragment.selectionSet);
		});
	return document.definitions.some(
		(definition) =>
			definition.kind === Kind.OPERATION_DEFINITION &&
			definition.operation === OperationTypeNode.QUERY &&
			selects(definition.selectionSet),
	);
}
