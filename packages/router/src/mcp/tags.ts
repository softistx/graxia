import { GraxiaConfigError } from '@softistx/graxia';
import {
	buildASTSchema,
	type ConstDirectiveNode,
	type DefinitionNode,
	type GraphQLSchema,
	isIntrospectionType,
	isSpecifiedScalarType,
	Kind,
	visit,
} from 'graphql';

/** What a `tags` option is: `true` for `tag:<name>`, or a function that names the permission of a tag (or none). */
export type TagPermission = true | ((tag: string) => string | undefined);

/** The `@tag(name:)` values of a node's directives. */
function tagsOf(directives: readonly ConstDirectiveNode[] | undefined) {
	return (directives ?? [])
		.filter((directive) => directive.name.value === 'tag')
		.flatMap((directive) => {
			const value = directive.arguments?.find(
				(a) => a.name.value === 'name',
			)?.value;
			return value?.kind === Kind.STRING ? [value.value] : [];
		});
}

/** The definitions of `schema`, as the AST it was built from. */
function definitionsOf(schema: GraphQLSchema): DefinitionNode[] {
	const nodes: DefinitionNode[] = [
		...(schema.astNode ? [schema.astNode] : []),
		...schema.extensionASTNodes,
	];
	for (const type of Object.values(schema.getTypeMap())) {
		if (isIntrospectionType(type) || isSpecifiedScalarType(type)) continue;
		if (type.astNode) nodes.push(type.astNode);
		// The router's public schema keeps extension nodes with fields only: name them.
		for (const extension of type.extensionASTNodes ?? [])
			nodes.push(
				'name' in extension && extension.name
					? extension
					: ({
							...extension,
							name: { kind: Kind.NAME, value: type.name },
						} as DefinitionNode),
			);
	}
	for (const directive of schema.getDirectives())
		if (directive.astNode) nodes.push(directive.astNode);
	return nodes;
}

/** A `@needs(permission:)` use. */
const needsNode = (permission: string): ConstDirectiveNode => ({
	kind: Kind.DIRECTIVE,
	name: { kind: Kind.NAME, value: 'needs' },
	arguments: [
		{
			kind: Kind.ARGUMENT,
			name: { kind: Kind.NAME, value: 'permission' },
			value: { kind: Kind.STRING, value: permission },
		},
	],
});

/**
 * The public schema with each `@tag(name: "x")` on a type or a field also read
 * as `@needs(permission: <permission of x>)`: the copy `createMcp` is given,
 * so `can` sees the tags. The router's own schema is not touched. A tag that
 * `tags` gives no permission stays a plain tag; a tag on anything but an
 * object, an interface or a field is ignored (`@needs` has no other place).
 */
export function withTagNeeds(
	schema: GraphQLSchema,
	tags: TagPermission,
): GraphQLSchema {
	const permissionOf = tags === true ? (tag: string) => `tag:${tag}` : tags;
	const add = <
		Node extends { directives?: readonly ConstDirectiveNode[] | undefined },
	>(
		node: Node,
	) => {
		const extra = tagsOf(node.directives).flatMap((tag) => {
			const permission = permissionOf(tag);
			return permission === undefined ? [] : [needsNode(permission)];
		});
		return extra.length === 0
			? undefined
			: { ...node, directives: [...(node.directives ?? []), ...extra] };
	};
	const document = visit(
		{ kind: Kind.DOCUMENT, definitions: definitionsOf(schema) },
		{
			FieldDefinition: { leave: add },
			ObjectTypeDefinition: { leave: add },
			ObjectTypeExtension: { leave: add },
			InterfaceTypeDefinition: { leave: add },
			InterfaceTypeExtension: { leave: add },
		},
	);
	try {
		return buildASTSchema(document, { assumeValidSDL: true });
	} catch (cause) {
		throw new GraxiaConfigError(
			`routerMcp could not read the supergraph's @tag directives: ${(cause as Error).message}`,
			{ cause },
		);
	}
}
