import {
	definePlugin,
	type ExecutionOutput,
	exposedError,
} from '@softistx/graxia';
import {
	type ASTNode,
	type DocumentNode,
	type GraphQLSchema,
	getNamedType,
	isCompositeType,
	Kind,
	TypeInfo,
	visit,
	visitWithTypeInfo,
} from 'graphql';

/** The names of the merged (entity) types of a stitched schema: the parents the router can refetch fields of. */
function mergedTypeNames(schema: GraphQLSchema): ReadonlySet<string> {
	const info = schema.extensions?.['stitchingInfo'] as
		| {
				mergedTypes?: Record<
					string,
					{ resolvers?: ReadonlyMap<unknown, unknown> }
				>;
		  }
		| undefined;
	// A type is refetchable only when a subgraph resolves it by key: roots and
	// value types are listed as merged but have no resolver.
	return new Set(
		Object.entries(info?.mergedTypes ?? {})
			.filter(([, merged]) => (merged.resolvers?.size ?? 0) > 0)
			.map(([name]) => name),
	);
}

const withoutDirective = (
	node: { directives?: readonly ASTNode[] | undefined },
	name: string,
) =>
	(node.directives ?? []).filter(
		(directive) =>
			directive.kind !== Kind.DIRECTIVE || directive.name.value !== name,
	);

const hasDirective = (
	node: { directives?: readonly { name: { value: string } }[] | undefined },
	name: string,
): boolean => (node.directives ?? []).some((d) => d.name.value === name);

/**
 * The document with `@defer` removed from every fragment (inline or named)
 * whose type the router cannot refetch fields of: neither a root operation
 * type nor a merged entity type. The router fetches a deferred field later
 * from its parent's key, so a parent without one would answer wrong data.
 * Those fields arrive in the initial payload; `@defer` changes when data
 * arrives, never what it is, and a server may ignore it.
 */
export function scopeDefer(
	document: DocumentNode,
	schema: GraphQLSchema,
): DocumentNode {
	const merged = mergedTypeNames(schema);
	const roots = new Set(
		[
			schema.getQueryType(),
			schema.getMutationType(),
			schema.getSubscriptionType(),
		].flatMap((type) => (type ? [type.name] : [])),
	);
	const refetchable = (name: string) => roots.has(name) || merged.has(name);
	// Named fragments first: a spread is judged by its definition's type.
	const fragmentTypes = new Map<string, string>();
	for (const definition of document.definitions)
		if (definition.kind === Kind.FRAGMENT_DEFINITION)
			fragmentTypes.set(
				definition.name.value,
				definition.typeCondition.name.value,
			);
	const typeInfo = new TypeInfo(schema);
	return visit(
		document,
		visitWithTypeInfo(typeInfo, {
			InlineFragment(node) {
				if (!hasDirective(node, 'defer')) return undefined;
				// Entered: the type is the condition's, or the parent's without one.
				const type = typeInfo.getType();
				const name =
					type && isCompositeType(getNamedType(type))
						? getNamedType(type).name
						: '';
				if (refetchable(name)) return undefined;
				return {
					...node,
					directives: withoutDirective(node, 'defer'),
				} as typeof node;
			},
			FragmentSpread(node) {
				if (!hasDirective(node, 'defer')) return undefined;
				if (refetchable(fragmentTypes.get(node.name.value) ?? ''))
					return undefined;
				return {
					...node,
					directives: withoutDirective(node, 'defer'),
				} as typeof node;
			},
		}),
	);
}

/** The root field nodes' names carrying `@stream`, when the operation has any. */
function rootStream(document: DocumentNode): string | undefined {
	for (const definition of document.definitions) {
		if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
		for (const selection of definition.selectionSet.selections)
			if (selection.kind === Kind.FIELD && hasDirective(selection, 'stream'))
				return selection.name.value;
	}
	return undefined;
}

/**
 * Keeps `@defer` to the places the router can serve it, and refuses
 * `@stream` on a root field before any subgraph is called. An internal
 * plugin (see {@link ROUTER_PLUGINS}).
 */
export const deferScope = definePlugin({
	name: 'router:defer-scope',
	onExecute({ args, executeFn, setExecuteFn, setResult }) {
		const field = rootStream(args.document);
		if (field)
			return setResult({
				errors: [
					exposedError(
						'STREAM_ON_ROOT_FIELD_NOT_SUPPORTED',
						`@stream on the root field ${field} is not supported by the router.`,
						{
							fix: 'Put @stream on a list below the root field, or read the root list whole.',
						},
					),
				],
			});
		setExecuteFn(
			async (run): Promise<ExecutionOutput> =>
				executeFn({ ...run, document: scopeDefer(run.document, run.schema) }),
		);
	},
});
