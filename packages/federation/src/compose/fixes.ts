/**
 * What to change for each composition error code, in one or two sentences.
 * The codes are the composer's, which follows Apollo Federation's.
 */
const FIXES: Readonly<Record<string, string>> = {
	INVALID_GRAPHQL:
		'Correct the SDL at this position: each subgraph must be valid GraphQL on its own, with the federation directives it uses imported by its @link.',
	INVALID_FIELD_SHARING:
		'Add @shareable to the field in every subgraph that resolves it, or keep it in one subgraph and mark it @external in the others. To move the field, use @override(from: "<subgraph>") in its new subgraph.',
	SATISFIABILITY_ERROR:
		'The router cannot reach the field from the root field in the query. Give the type a @key in the subgraph that has the field (and a reference resolver), or mark the field @shareable and resolve it in the subgraph the query starts from.',
	KEY_INVALID_FIELDS:
		'Name in @key(fields:) only fields the type declares in this subgraph. Add the field to the type, or correct the selection.',
	KEY_FIELDS_HAS_ARGS:
		'A @key cannot select a field that takes arguments. Use a field without arguments as the key.',
	KEY_FIELDS_SELECT_INVALID_TYPE:
		'A @key cannot select a list, an interface or a union field. Use scalar, enum or object fields.',
	KEY_INVALID_FIELDS_TYPE:
		'Write @key(fields:) as a string of field names, such as @key(fields: "id").',
	KEY_DIRECTIVE_IN_FIELDS_ARG:
		'Remove the directive from the selection inside @key(fields:).',
	KEY_UNSUPPORTED_ON_INTERFACE:
		'@key on an interface needs federation v2.3 or later: raise the version in the @link, or move the @key to the object types.',
	EXTERNAL_UNUSED:
		'Remove the @external field, or use it: name it in a @key, in @requires(fields:) of a field of this type, or in @provides(fields:) of a field returning this type.',
	EXTERNAL_MISSING_ON_BASE:
		'An @external field must be resolved by another subgraph. Declare the field without @external in the subgraph that owns it.',
	EXTERNAL_TYPE_MISMATCH:
		'Give the @external field the same type as in the subgraph that resolves it.',
	EXTERNAL_ARGUMENT_MISSING:
		'Declare on the @external field the arguments it has in the subgraph that resolves it.',
	REQUIRES_INVALID_FIELDS:
		'Name in @requires(fields:) only fields the type declares in this subgraph, each marked @external.',
	REQUIRES_FIELDS_MISSING_EXTERNAL:
		'Mark @external every field named in @requires(fields:), and resolve it in another subgraph.',
	PROVIDES_INVALID_FIELDS:
		"Name in @provides(fields:) only fields of the field's return type that this subgraph declares.",
	PROVIDES_FIELDS_MISSING_EXTERNAL:
		'Mark @external, on the returned type, every field named in @provides(fields:).',
	PROVIDES_ON_NON_OBJECT_FIELD:
		'Use @provides only on a field that returns an object type.',
	FIELD_TYPE_MISMATCH:
		'Give the field the same type in every subgraph. Only nullability and list wrapping may differ between subgraphs, never the named type.',
	FIELD_ARGUMENT_TYPE_MISMATCH:
		'Give the argument the same type in every subgraph that declares the field.',
	FIELD_ARGUMENT_DEFAULT_MISMATCH:
		'Give the argument the same default value in every subgraph, or none.',
	INPUT_FIELD_DEFAULT_MISMATCH:
		'Give the input field the same default value in every subgraph, or none.',
	REQUIRED_ARGUMENT_MISSING_IN_SOME_SUBGRAPH:
		'Declare the required argument in every subgraph that has the field, or make it optional.',
	REQUIRED_INPUT_FIELD_MISSING_IN_SOME_SUBGRAPH:
		'Declare the required input field in every subgraph that has the input type, or make it optional.',
	TYPE_KIND_MISMATCH:
		'One name is one kind of type in the supergraph. Rename the type in one subgraph, or declare it with the same kind (object, interface, input, enum, scalar, union) everywhere.',
	ENUM_VALUE_MISMATCH:
		'An enum used as both an input and an output must have the same values in every subgraph. Add the missing values.',
	EMPTY_MERGED_ENUM_TYPE:
		'An enum used only as an input keeps the values every subgraph has. Declare at least one value in all of them.',
	EMPTY_MERGED_INPUT_TYPE:
		'An input type keeps the fields every subgraph has. Declare at least one field in all of them.',
	EXTENSION_WITH_NO_BASE:
		'Declare the type (without "extend") in one subgraph, or write the extension as a definition.',
	INTERFACE_FIELD_NO_IMPLEM:
		'Declare the interface field on every type that implements the interface, in a subgraph that resolves it.',
	INTERFACE_KEY_NOT_ON_IMPLEMENTATION:
		'Repeat the @key of the interface on each type that implements it in this subgraph.',
	INTERFACE_OBJECT_USAGE_ERROR:
		'@interfaceObject needs the interface itself, with a @key, in another subgraph. Declare it there, or drop @interfaceObject.',
	INVALID_SHAREABLE_USAGE:
		'Use @shareable on object types and their fields only, not on an interface field.',
	OVERRIDE_FROM_SELF_ERROR:
		'@override(from:) names the subgraph the field moves away from, not the one that declares the @override.',
	OVERRIDE_SOURCE_HAS_OVERRIDE:
		'Only one subgraph can @override a field. Remove the @override in one of the two.',
	OVERRIDE_COLLISION_WITH_ANOTHER_DIRECTIVE:
		'Remove @override, or the other directive: an overridden field cannot also be @external, @provides or @requires.',
	OVERRIDE_ON_INTERFACE:
		'Use @override on the fields of the object types, not on an interface field.',
	NO_QUERIES:
		'Declare a query root field in at least one subgraph, such as "type Query { me: User }".',
	QUERY_ROOT_TYPE_INACCESSIBLE:
		'Remove @inaccessible from the query root type: the supergraph needs it.',
	ONLY_INACCESSIBLE_CHILDREN:
		'Leave at least one field or value without @inaccessible, or mark the type itself @inaccessible.',
	REFERENCED_INACCESSIBLE:
		'An @inaccessible type cannot be the type of a visible field. Mark the field @inaccessible too, or remove it from the type.',
	REQUIRED_INACCESSIBLE:
		'A required argument or input field cannot be @inaccessible. Make it optional or give it a default value.',
	UNKNOWN_FEDERATION_LINK_VERSION:
		'Use a federation version the composer knows in the @link url: v2.0 to v2.9.',
	UNKNOWN_LINK_VERSION:
		'Use a version of the linked specification that the composer knows.',
	INVALID_LINK_DIRECTIVE_USAGE:
		'Write the @link with a url and an import list: @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"]).',
	INVALID_LINK_IDENTIFIER:
		'Write the @link url as "<specification>/<name>/v<major>.<minor>", such as "https://specs.apollo.dev/federation/v2.9".',
	LINK_IMPORT_NAME_MISMATCH:
		'Import a directive with its "@" and a type without: { name: "@key", as: "@primaryKey" }.',
	INVALID_SUBGRAPH_NAME:
		'Rename the subgraph: "_" is reserved, and a name is letters, digits, "-" and "_".',
	DIRECTIVE_COMPOSITION_ERROR:
		'A directive named by @composeDirective must come from a @link of this subgraph and keep one definition and one major version across the subgraphs.',
	DIRECTIVE_DEFINITION_INVALID:
		'Remove your own definition of the federation directive, or give it the definition of the linked version.',
	TYPE_DEFINITION_INVALID:
		'Remove your own definition of the federation type, or give it the definition of the linked version.',
	UNSUPPORTED_FEATURE:
		'The composer does not support this feature. Remove it from the subgraph.',
};

const FALLBACK =
	'Change the subgraph the message names. The code is one of Apollo Federation\'s composition error codes, listed in its "Composition errors" reference.';

/** The fix hint of a composition error code; a general one for a code the table does not have. */
export function fixFor(code: string): string {
	return FIXES[code] ?? FALLBACK;
}

/** @internal The codes the table covers, for its spec. */
export const FIXED_CODES: readonly string[] = Object.keys(FIXES);
