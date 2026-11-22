import {
	type ASTNode,
	buildASTSchema,
	type DocumentNode,
	GraphQLError,
	type GraphQLSchema,
	Kind,
	parse,
	Source,
	type TypeDefinitionNode,
	type TypeExtensionNode,
	validateSchema,
	visit,
} from 'graphql';
import { placeIn } from '../source';
import {
	isMachineryDirective,
	isMachineryType,
	type Machinery,
	machineryOf,
} from './link-machinery';
import { fileOf } from './subgraphs';
import type { ApiSchemaError, ApiSchemaResult } from './types';

const SYNTAX_FIX =
	'Correct the syntax at this position, or pass the supergraph SDL as composeSupergraph wrote it.';
const SCHEMA_FIX =
	'Pass the supergraph SDL as composeSupergraph wrote it. Once the join and link machinery and the @inaccessible elements are taken out, what is left must be a valid schema: no field of a type that is hidden, no type left without a field.';

type Named = { readonly name: { readonly value: string } };

function isHidden(node: ASTNode, machinery: Machinery): boolean {
	const directives = (node as { directives?: readonly Named[] }).directives;
	return (
		directives?.some(({ name }) => machinery.inaccessible.has(name.value)) ??
		false
	);
}

function isTypeDefinition(
	node: ASTNode,
): node is TypeDefinitionNode | TypeExtensionNode {
	switch (node.kind) {
		case Kind.SCALAR_TYPE_DEFINITION:
		case Kind.OBJECT_TYPE_DEFINITION:
		case Kind.INTERFACE_TYPE_DEFINITION:
		case Kind.UNION_TYPE_DEFINITION:
		case Kind.ENUM_TYPE_DEFINITION:
		case Kind.INPUT_OBJECT_TYPE_DEFINITION:
		case Kind.SCALAR_TYPE_EXTENSION:
		case Kind.OBJECT_TYPE_EXTENSION:
		case Kind.INTERFACE_TYPE_EXTENSION:
		case Kind.UNION_TYPE_EXTENSION:
		case Kind.ENUM_TYPE_EXTENSION:
		case Kind.INPUT_OBJECT_TYPE_EXTENSION:
			return true;
		default:
			return false;
	}
}

/**
 * `node` without the hidden types among the interfaces it implements or the
 * members of its union, or `undefined` when it names none.
 */
function withoutHiddenNames(
	node: ASTNode,
	hidden: ReadonlySet<string>,
): ASTNode | undefined {
	const { interfaces, types } = node as {
		interfaces?: readonly Named[];
		types?: readonly Named[];
	};
	const names = (list: readonly Named[] | undefined) =>
		list?.some(({ name }) => hidden.has(name.value))
			? list.filter(({ name }) => !hidden.has(name.value))
			: undefined;
	const kept = { interfaces: names(interfaces), types: names(types) };
	if (!kept.interfaces && !kept.types) return undefined;
	return {
		...node,
		...(kept.interfaces ? { interfaces: kept.interfaces } : {}),
		...(kept.types ? { types: kept.types } : {}),
	} as ASTNode;
}

/**
 * The document of the API schema: `document` without the definitions and the
 * applications of the linked specifications, and without what `@inaccessible`
 * hides (types, fields, arguments, input fields, enum values, and a hidden
 * type among the members of a union, the interfaces of a type or the root
 * operation types of the schema).
 */
function publicDocument(document: DocumentNode): DocumentNode {
	const machinery = machineryOf(document);
	const hidden = new Set<string>();
	for (const definition of document.definitions) {
		if (isTypeDefinition(definition) && isHidden(definition, machinery)) {
			hidden.add(definition.name.value);
		}
	}
	return visit(document, {
		enter(node) {
			if (
				node.kind === Kind.DIRECTIVE ||
				node.kind === Kind.DIRECTIVE_DEFINITION
			) {
				return isMachineryDirective(node.name.value, machinery)
					? null
					: undefined;
			}
			if (isTypeDefinition(node)) {
				const name = node.name.value;
				if (hidden.has(name) || isMachineryType(name, machinery)) return null;
				return withoutHiddenNames(node, hidden);
			}
			// a hidden Mutation or Subscription is no root of the API schema
			if (node.kind === Kind.OPERATION_TYPE_DEFINITION) {
				return hidden.has(node.type.name.value) ? null : undefined;
			}
			if (
				node.kind === Kind.FIELD_DEFINITION ||
				node.kind === Kind.INPUT_VALUE_DEFINITION ||
				node.kind === Kind.ENUM_VALUE_DEFINITION
			) {
				return isHidden(node, machinery) ? null : undefined;
			}
			return undefined;
		},
	});
}

/**
 * An error of graphql as an `ApiSchemaError`. The position is read only from
 * an error that has its source: an error over a node that lost it has none.
 */
function toError(
	cause: unknown,
	code: ApiSchemaError['code'],
	fix: string,
	source: Source,
): ApiSchemaError {
	const message = cause instanceof Error ? cause.message : String(cause);
	const offset =
		cause instanceof GraphQLError ? cause.positions?.[0] : undefined;
	const origin = cause instanceof GraphQLError ? cause.source : undefined;
	const place =
		origin && offset !== undefined ? placeIn(origin, offset) : undefined;
	const file = fileOf(source.name);
	return {
		code,
		message,
		fix,
		...(file === undefined ? {} : { file }),
		...(place ? { line: place.line, column: place.column } : {}),
	};
}

function build(document: DocumentNode, source: Source): ApiSchemaResult {
	let schema: GraphQLSchema;
	try {
		schema = buildASTSchema(publicDocument(document));
	} catch (cause) {
		// graphql joins the SDL errors into one plain Error, a blank line between two
		const messages =
			cause instanceof Error ? cause.message.split('\n\n') : [cause];
		return {
			ok: false,
			errors: messages.map((message) =>
				toError(message, 'INVALID_API_SCHEMA', SCHEMA_FIX, source),
			),
		};
	}
	const invalid = validateSchema(schema);
	if (invalid.length === 0) return { ok: true, schema };
	return {
		ok: false,
		errors: invalid.map((error) =>
			toError(error, 'INVALID_API_SCHEMA', SCHEMA_FIX, source),
		),
	};
}

/**
 * The API schema of a supergraph: what a client of the router can query. The
 * supergraph SDL also holds what the router plans with, which is taken out:
 *
 * - the definitions and the applications of every specification its `@link`s
 *   name (`@link`, `@join__type`, `join__Graph`, `link__Import`, `@tag`…), and
 *   those of `link`, `join` and `inaccessible` whatever it links;
 * - what `@inaccessible` hides: a type, a field, an argument, an input field,
 *   an enum value, and a hidden type in a union or among the interfaces of a
 *   type.
 *
 * A schema with none of them (an API schema already) comes back as it is.
 * Give a graphql `Source` to name the file in the errors.
 *
 * SDL that does not parse, or whose public part is not a valid schema, does
 * not throw: `ok` is `false` and each error has a `code`, graphql's `message`,
 * a `fix` and, when graphql gives one, a `line` and a `column`.
 *
 * @example
 * const api = apiSchemaFromSupergraph(result.supergraphSdl);
 * if (api.ok) await Bun.write('api.graphql', printSchema(api.schema));
 */
export function apiSchemaFromSupergraph(sdl: string | Source): ApiSchemaResult {
	if (typeof sdl !== 'string' && !(sdl instanceof Source)) {
		const given = sdl === null ? 'null' : typeof sdl;
		return {
			ok: false,
			errors: [
				{
					code: 'INVALID_GRAPHQL',
					message: `A supergraph SDL is a string or a graphql Source, not ${given}.`,
					fix: 'Pass the text of the supergraph, such as await Bun.file("supergraph.graphql").text().',
				},
			],
		};
	}
	const source = typeof sdl === 'string' ? new Source(sdl) : sdl;
	let document: DocumentNode;
	try {
		document = parse(source);
	} catch (cause) {
		return {
			ok: false,
			errors: [toError(cause, 'INVALID_GRAPHQL', SYNTAX_FIX, source)],
		};
	}
	return build(document, source);
}
