import {
	definePlugin,
	type ExecutionOutput,
	exposedError,
} from '@softistx/graxia';
import {
	type ASTNode,
	type DirectiveNode,
	type DocumentNode,
	type ExecutionArgs,
	type GraphQLSchema,
	getNamedType,
	getOperationAST,
	isCompositeType,
	Kind,
	type OperationDefinitionNode,
	type SelectionSetNode,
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

type Variables = ExecutionArgs['variableValues'];

/**
 * The boolean `if` of a directive, tri-state: `undefined` when the document
 * and the variables do not settle it. Mirrors core's `would-be-incremental.ts`
 * (core keeps it internal): change one, check the other.
 */
function ifOf(
	directive: DirectiveNode,
	operation: OperationDefinitionNode,
	variables: Variables,
	whenAbsent: boolean,
): boolean | undefined {
	const arg = directive.arguments?.find((a) => a.name.value === 'if');
	if (!arg) return whenAbsent;
	const { value } = arg;
	if (value.kind === Kind.BOOLEAN) return value.value;
	if (value.kind !== Kind.VARIABLE) return undefined;
	const name = value.name.value;
	if (variables && Object.hasOwn(variables, name)) {
		const given = variables[name];
		return typeof given === 'boolean' ? given : undefined;
	}
	const fallback = operation.variableDefinitions?.find(
		(d) => d.variable.name.value === name,
	)?.defaultValue;
	if (!fallback) return whenAbsent;
	return fallback.kind === Kind.BOOLEAN ? fallback.value : undefined;
}

/** Whether `@skip` / `@include` provably leave the selection out of the answer. */
function provablyExcluded(
	directives: readonly DirectiveNode[] | undefined,
	operation: OperationDefinitionNode,
	variables: Variables,
): boolean {
	return (directives ?? []).some(
		(d) =>
			(d.name.value === 'skip' &&
				ifOf(d, operation, variables, true) === true) ||
			(d.name.value === 'include' &&
				ifOf(d, operation, variables, false) === false),
	);
}

/**
 * The name of the first root field of the selected operation that carries a
 * `@stream` that is not provably off, through fragment spreads and inline
 * fragments on the root. A selection provably skipped is not looked at.
 *
 * The router never streams a root field, so what the document and variables
 * leave uncertain (a non-boolean `if`) counts as active: refusing is the safe
 * side, and such a document is invalid anyway (`if` is `Boolean!`).
 */
function rootStream(args: ExecutionArgs): string | undefined {
	const { document, operationName, variableValues } = args;
	const operation = getOperationAST(document, operationName);
	if (!operation) return undefined;
	const fragments = new Map(
		document.definitions.flatMap((d) =>
			d.kind === Kind.FRAGMENT_DEFINITION ? [[d.name.value, d] as const] : [],
		),
	);
	const seen = new Set<string>();
	const walk = (set: SelectionSetNode): string | undefined => {
		for (const sel of set.selections) {
			if (provablyExcluded(sel.directives, operation, variableValues)) continue;
			if (sel.kind === Kind.FIELD) {
				const stream = sel.directives?.find((d) => d.name.value === 'stream');
				if (stream && ifOf(stream, operation, variableValues, true) !== false)
					return sel.name.value;
			} else if (sel.kind === Kind.INLINE_FRAGMENT) {
				const found = walk(sel.selectionSet);
				if (found) return found;
			} else {
				const name = sel.name.value;
				if (seen.has(name)) continue;
				seen.add(name);
				const fragment = fragments.get(name);
				const found = fragment && walk(fragment.selectionSet);
				if (found) return found;
			}
		}
		return undefined;
	};
	return walk(operation.selectionSet);
}

/**
 * Keeps `@defer` to the places the router can serve it, and refuses
 * `@stream` on a root field before any subgraph is called. An internal
 * plugin (see {@link ROUTER_PLUGINS}).
 */
export const deferScope = definePlugin({
	name: 'router:defer-scope',
	onExecute({ args, executeFn, setExecuteFn, setResult }) {
		const field = rootStream(args);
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
