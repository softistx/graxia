import { type DefinitionNode, Kind, parse } from 'graphql';

/** The keyword that declares the type each kind of extension extends. Scalars are left out: an empty `scalar X` changes nothing an extension could not. */
const KEYWORD: Partial<Record<Kind, string>> = {
	[Kind.OBJECT_TYPE_EXTENSION]: 'type',
	[Kind.INTERFACE_TYPE_EXTENSION]: 'interface',
	[Kind.UNION_TYPE_EXTENSION]: 'union',
	[Kind.ENUM_TYPE_EXTENSION]: 'enum',
	[Kind.INPUT_OBJECT_TYPE_EXTENSION]: 'input',
};

/**
 * An empty definition for each `extend type X` (or interface, union, enum,
 * input) whose `X` the document never declares. Federation allows such an
 * orphan extension (`extend type Mutation` alone is common); graphql does
 * not, so the base it extends is added.
 */
export function orphanDefinitions(
	definitions: readonly DefinitionNode[],
): readonly DefinitionNode[] {
	const declared = new Set<string>();
	for (const definition of definitions) {
		if (definition.kind.endsWith('TypeDefinition') && 'name' in definition) {
			declared.add(definition.name?.value ?? '');
		}
	}
	const added: string[] = [];
	for (const definition of definitions) {
		const keyword = KEYWORD[definition.kind];
		if (!keyword || !('name' in definition) || !definition.name) continue;
		const name = definition.name.value;
		if (declared.has(name)) continue;
		declared.add(name);
		added.push(`${keyword} ${name}`);
	}
	return added.length
		? parse(added.join('\n'), { noLocation: true }).definitions
		: [];
}
