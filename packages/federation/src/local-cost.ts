import {
	type DirectiveDefinitionNode,
	type DocumentNode,
	Kind,
	visit,
} from 'graphql';
import { CORE_OWNED, federationDefinitions } from './directives';
import type { FederationLink } from './link';

/** graxia's own `@cost` and `@listSize`, with federation v2.9's shape. */
const LOCAL = federationDefinitions('v2.9', (element) =>
	element.replace(/^@/, ''),
).filter(
	(definition): definition is DirectiveDefinitionNode =>
		definition.kind === Kind.DIRECTIVE_DEFINITION &&
		CORE_OWNED.has(definition.name.value),
);

/**
 * The definitions of `@cost` and `@listSize` for a document that applies them
 * without importing them from its federation `@link` and without declaring
 * them. They are then graxia's own, local to the subgraph, and a composer
 * refuses an application whose directive nothing defines: with the
 * definition it reads a directive of the subgraph, which it leaves out of the
 * supergraph.
 */
export function localCostDefinitions(
	document: DocumentNode,
	link: FederationLink,
): readonly DirectiveDefinitionNode[] {
	const declared = new Set<string>();
	for (const definition of document.definitions) {
		if (definition.kind === Kind.DIRECTIVE_DEFINITION) {
			declared.add(definition.name.value);
		}
	}
	const applied = new Set<string>();
	visit(document, {
		[Kind.DIRECTIVE]: (node) => {
			applied.add(node.name.value);
		},
	});
	return LOCAL.filter(
		({ name }) =>
			applied.has(name.value) &&
			!declared.has(name.value) &&
			link.nameOf(`@${name.value}`) !== name.value,
	);
}
