import {
	type ASTNode,
	buildASTSchema,
	type ConstDirectiveNode,
	type ConstValueNode,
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
import { fileOf } from './subgraphs';
import type { ApiSchemaError, ApiSchemaResult } from './types';

const SYNTAX_FIX =
	'Correct the syntax at this position, or pass the supergraph SDL as composeSupergraph wrote it.';
const SCHEMA_FIX =
	'Pass the supergraph SDL as composeSupergraph wrote it. Once the join and link machinery and the @inaccessible elements are taken out, what is left must be a valid schema: no field of a type that is hidden, no type left without a field.';

/** The specifications every supergraph links, taken out even when the `@link` is missing. */
const ALWAYS = ['link', 'join', 'inaccessible'];

/** What a supergraph adds to the schema for the router, by name. */
interface Machinery {
	/** The names the linked specifications go by: `join` owns `@join__field` and `join__Graph`. */
	readonly namespaces: ReadonlySet<string>;
	/** The directives imported by name from a specification, without their `@`. */
	readonly directives: ReadonlySet<string>;
	/** The types imported by name from a specification. */
	readonly types: ReadonlySet<string>;
	/** The names `@inaccessible` goes by, without their `@`. */
	readonly inaccessible: ReadonlySet<string>;
}

function argument(
	directive: ConstDirectiveNode,
	name: string,
): ConstValueNode | undefined {
	return directive.arguments?.find((arg) => arg.name.value === name)?.value;
}

function text(value: ConstValueNode | undefined): string | undefined {
	return value?.kind === Kind.STRING ? value.value : undefined;
}

/** `join` of `https://specs.apollo.dev/join/v0.5`: the segment before the version, or the last one. */
function specName(url: string | undefined): string | undefined {
	const segments = (url ?? '').split(/[?#]/)[0]?.split('/').filter(Boolean);
	const last = segments?.at(-1);
	return last !== undefined && /^v\d/.test(last) ? segments?.at(-2) : last;
}

/** The `{ name, as }` of each entry of an `import:` list, a string being its own name. */
function importsOf(
	directive: ConstDirectiveNode,
): readonly { readonly name: string; readonly as: string }[] {
	const list = argument(directive, 'import');
	if (list?.kind !== Kind.LIST) return [];
	return list.values.flatMap((entry) => {
		if (entry.kind === Kind.STRING) {
			return [{ name: entry.value, as: entry.value }];
		}
		if (entry.kind !== Kind.OBJECT) return [];
		const field = (name: string) =>
			text(entry.fields.find((one) => one.name.value === name)?.value);
		const name = field('name');
		return name === undefined ? [] : [{ name, as: field('as') ?? name }];
	});
}

/** Reads the `@link`s of the schema definition and its extensions. */
function machineryOf(document: DocumentNode): Machinery {
	const namespaces = new Set(ALWAYS);
	const directives = new Set<string>();
	const types = new Set<string>();
	const inaccessible = new Set(['inaccessible']);
	for (const definition of document.definitions) {
		if (
			definition.kind !== Kind.SCHEMA_DEFINITION &&
			definition.kind !== Kind.SCHEMA_EXTENSION
		) {
			continue;
		}
		for (const directive of definition.directives ?? []) {
			if (directive.name.value !== 'link') continue;
			const spec = specName(text(argument(directive, 'url')));
			const namespace = text(argument(directive, 'as')) ?? spec;
			if (namespace !== undefined) namespaces.add(namespace);
			if (spec === 'inaccessible' && namespace !== undefined) {
				inaccessible.add(namespace);
			}
			for (const { name, as } of importsOf(directive)) {
				if (!as.startsWith('@')) types.add(as);
				else {
					directives.add(as.slice(1));
					if (name === '@inaccessible') inaccessible.add(as.slice(1));
				}
			}
		}
	}
	return { namespaces, directives, types, inaccessible };
}

/** The namespace of `join__Graph` or `@join__field`: what is before the `__`. */
function prefixOf(name: string): string | undefined {
	const at = name.indexOf('__');
	return at > 0 ? name.slice(0, at) : undefined;
}

function isMachineryType(name: string, machinery: Machinery): boolean {
	const prefix = prefixOf(name);
	return (
		machinery.types.has(name) ||
		(prefix !== undefined && machinery.namespaces.has(prefix))
	);
}

function isMachineryDirective(name: string, machinery: Machinery): boolean {
	return (
		machinery.namespaces.has(name) ||
		machinery.directives.has(name) ||
		isMachineryType(name, machinery)
	);
}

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
 * type among the members of a union or the interfaces of a type).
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
