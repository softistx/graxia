import {
	type FragmentDefinitionNode,
	type GraphQLInputType,
	type GraphQLObjectType,
	type GraphQLOutputType,
	type GraphQLSchema,
	getNamedType,
	getOperationAST,
	isAbstractType,
	isEnumType,
	isInputObjectType,
	isListType,
	isNonNullType,
	isObjectType,
	isScalarType,
	Kind,
	type OperationTypeNode,
	type SelectionSetNode,
	type ValueNode,
} from 'graphql';
import type { SubgraphResult } from '../executor/response';

/** The entity field of a subgraph. */
const ENTITIES = '_entities';

/** What a subgraph request is answered with: its document and variables, and the public schema the answer is shaped by. */
interface Context {
	readonly schema: GraphQLSchema;
	readonly fragments: ReadonlyMap<string, FragmentDefinitionNode>;
	readonly variables: Readonly<Record<string, unknown>>;
}

/** A value for a scalar: one that any scalar of the built-in set, and most custom ones, take. */
function scalar(name: string): unknown {
	switch (name) {
		case 'Int':
			return 1;
		case 'Float':
			return 1.5;
		case 'Boolean':
			return false;
		default:
			return 'x';
	}
}

/** Whether the fields of a fragment on `condition` apply to an object of `type`. */
function applies(
	ctx: Context,
	condition: string | undefined,
	type: GraphQLObjectType,
): boolean {
	if (condition === undefined || condition === type.name) return true;
	const named = ctx.schema.getType(condition);
	return !!named && isAbstractType(named) && ctx.schema.isSubType(named, type);
}

/** An object of `type` with the fields `set` selects, each a stand-in of its type. */
function fill(
	ctx: Context,
	type: GraphQLObjectType,
	set: SelectionSetNode,
	out: Record<string, unknown>,
): Record<string, unknown> {
	for (const selection of set.selections) {
		if (selection.kind === Kind.FIELD) {
			const key = selection.alias?.value ?? selection.name.value;
			const field = type.getFields()[selection.name.value];
			if (selection.name.value === '__typename') out[key] = type.name;
			else
				out[key] = field
					? value(ctx, field.type, selection.selectionSet)
					: null;
			continue;
		}
		const fragment =
			selection.kind === Kind.INLINE_FRAGMENT
				? selection
				: ctx.fragments.get(selection.name.value);
		if (fragment && applies(ctx, fragment.typeCondition?.name.value, type))
			fill(ctx, type, fragment.selectionSet, out);
	}
	return out;
}

/** A stand-in for a value of `type`: a single-element list, the first enum value, an object of the first possible type. */
function value(
	ctx: Context,
	type: GraphQLOutputType,
	set: SelectionSetNode | undefined,
): unknown {
	if (isNonNullType(type)) return value(ctx, type.ofType, set);
	if (isListType(type)) return [value(ctx, type.ofType, set)];
	if (isEnumType(type)) return type.getValues()[0]?.name ?? null;
	if (isScalarType(type)) return scalar(type.name);
	const object = isObjectType(type)
		? type
		: ctx.schema.getPossibleTypes(type as never)[0];
	return object && set ? fill(ctx, object, set, {}) : null;
}

/** How many entities an `_entities` field is asked for, and their types. */
function representations(
	node: ValueNode | undefined,
	variables: Readonly<Record<string, unknown>>,
): { __typename?: string }[] {
	if (node?.kind === Kind.VARIABLE) {
		const given = variables[node.name.value];
		if (Array.isArray(given)) return given as { __typename?: string }[];
	}
	if (node?.kind === Kind.LIST)
		return node.values.map(() => ({}) as { __typename?: string });
	return [{}];
}

/** The entities an `_entities` field answers: one object per representation. */
function entities(
	ctx: Context,
	arg: ValueNode | undefined,
	set: SelectionSetNode | undefined,
): unknown[] {
	return representations(arg, ctx.variables).map((representation) => {
		const named = representation.__typename
			? ctx.schema.getType(representation.__typename)
			: undefined;
		const first = set?.selections.find(
			(selection) => selection.kind === Kind.INLINE_FRAGMENT,
		);
		const guess =
			first?.kind === Kind.INLINE_FRAGMENT && first.typeCondition
				? ctx.schema.getType(first.typeCondition.name.value)
				: undefined;
		const type = named ?? guess;
		return type && isObjectType(type) && set
			? fill(ctx, type, set, {
					...representation,
				})
			: null;
	});
}

/**
 * The answer of a dry run to a request for a subgraph: stand-in data shaped
 * by the request's own selection (read against the public schema, which has
 * every field of every subgraph), so that stitching goes on to plan the
 * entity fetches that follow. No subgraph is called.
 */
export function mockResponse(
	schema: GraphQLSchema,
	request: {
		readonly document: Parameters<typeof getOperationAST>[0];
		readonly operationName?: string | undefined;
		readonly variables?: Record<string, unknown> | undefined;
	},
	operationType: OperationTypeNode,
): SubgraphResult {
	const operation = getOperationAST(request.document, request.operationName);
	const root = schema.getRootType(operationType);
	if (!operation || !root) return { data: null };
	const ctx: Context = {
		schema,
		fragments: new Map(
			request.document.definitions
				.filter((node) => node.kind === Kind.FRAGMENT_DEFINITION)
				.map((node) => [node.name.value, node]),
		),
		variables: request.variables ?? {},
	};
	const data: Record<string, unknown> = {};
	for (const selection of operation.selectionSet.selections) {
		if (selection.kind !== Kind.FIELD) continue;
		const key = selection.alias?.value ?? selection.name.value;
		const field = root.getFields()[selection.name.value];
		if (selection.name.value === ENTITIES)
			data[key] = entities(
				ctx,
				selection.arguments?.find((arg) => arg.name.value === 'representations')
					?.value,
				selection.selectionSet,
			);
		else
			data[key] = field ? value(ctx, field.type, selection.selectionSet) : null;
	}
	return { data };
}

/** How deep a stand-in input object nests: a recursive input type stops here. */
const MAX_INPUT_DEPTH = 4;

/**
 * A value for a variable of `type`: a stand-in of the same kind. A list is
 * empty, an input object holds its required fields only, and one nested past
 * `MAX_INPUT_DEPTH` (a recursive input type) is empty.
 */
export function mockInput(
	schema: GraphQLSchema,
	type: GraphQLInputType,
	depth = 0,
): unknown {
	if (isNonNullType(type)) return mockInput(schema, type.ofType, depth);
	if (isListType(type)) return [];
	const named = getNamedType(type);
	if (isEnumType(named)) return named.getValues()[0]?.name ?? null;
	if (isInputObjectType(named)) {
		const object: Record<string, unknown> = {};
		if (depth >= MAX_INPUT_DEPTH) return object;
		for (const field of Object.values(named.getFields()))
			if (isNonNullType(field.type) && field.defaultValue === undefined)
				object[field.name] = mockInput(schema, field.type, depth + 1);
		return object;
	}
	return isScalarType(named) ? scalar(named.name) : null;
}
