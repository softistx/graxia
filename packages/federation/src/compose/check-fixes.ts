import type { SchemaChange } from 'graphql';

const NOTHING = 'Nothing to change: the operations clients send keep working.';
const OPTIONAL =
	'Check that the resolver behaves as before when it is left out: operations written before it exists do not send it.';
const DEFAULT =
	'Operations that leave it out now get the new default. Keep the previous default, or check each operation that relies on it.';
const NOT_REQUIRED =
	'Make it optional or give it a default value: operations written before it exists do not send it.';

/**
 * What to do about each change graphql's `findSchemaChanges` reports. The
 * record is over graphql's own union, so a type added by a graphql release
 * fails the typecheck until it has its line.
 */
const FIXES: Readonly<Record<SchemaChange['type'], string>> = {
	// breaking
	TYPE_REMOVED:
		'Keep the type until no operation names it. If it was hidden with @inaccessible, remove the directive; if a subgraph stopped declaring it, declare it again.',
	TYPE_CHANGED_KIND:
		'Keep the kind of the type. Introduce the new shape under a new name and move the fields that return it one by one.',
	TYPE_REMOVED_FROM_UNION:
		'Keep the type in the union until no operation spreads a fragment on it there. If the type was hidden with @inaccessible, remove the directive.',
	VALUE_REMOVED_FROM_ENUM:
		'Keep the enum value and mark it @deprecated until no operation sends it. If it was hidden with @inaccessible, remove the directive.',
	REQUIRED_INPUT_FIELD_ADDED: NOT_REQUIRED,
	IMPLEMENTED_INTERFACE_REMOVED:
		'Keep the interface on the type until no operation reads the type through it.',
	FIELD_REMOVED:
		'Keep the field and mark it @deprecated until no operation selects it. If it was hidden with @inaccessible, remove the directive; if a subgraph stopped declaring it, declare it again.',
	FIELD_CHANGED_KIND:
		'Keep the type of the field. Add a field of the new type beside it and mark the old one @deprecated.',
	REQUIRED_ARG_ADDED: NOT_REQUIRED,
	ARG_REMOVED:
		'Keep the argument and mark it @deprecated until no operation passes it. If it was hidden with @inaccessible, remove the directive.',
	ARG_CHANGED_KIND:
		'Keep the type of the argument: a stricter type refuses values that operations send today. Add an argument of the new type beside it and mark the old one @deprecated.',
	DIRECTIVE_REMOVED:
		'Keep the definition of the directive until no operation applies it.',
	DIRECTIVE_ARG_REMOVED:
		'Keep the argument of the directive until no operation passes it.',
	REQUIRED_DIRECTIVE_ARG_ADDED: NOT_REQUIRED,
	DIRECTIVE_REPEATABLE_REMOVED:
		'Keep the directive repeatable until no operation applies it twice in one place.',
	DIRECTIVE_LOCATION_REMOVED:
		'Keep the location on the directive until no operation applies it there.',
	// dangerous
	VALUE_ADDED_TO_ENUM:
		'Check that clients handle a value they do not know (a default branch) before a field returns it.',
	TYPE_ADDED_TO_UNION:
		'Check that clients handle a member they have no fragment for before a field returns it.',
	OPTIONAL_INPUT_FIELD_ADDED: OPTIONAL,
	OPTIONAL_ARG_ADDED: OPTIONAL,
	IMPLEMENTED_INTERFACE_ADDED:
		'Check that the clients selecting the interface handle this type among its results.',
	ARG_DEFAULT_VALUE_CHANGE: DEFAULT,
	INPUT_FIELD_DEFAULT_VALUE_CHANGE: DEFAULT,
	// safe
	DESCRIPTION_CHANGED: NOTHING,
	TYPE_ADDED: NOTHING,
	DIRECTIVE_ADDED: NOTHING,
	FIELD_ADDED: NOTHING,
	DIRECTIVE_REPEATABLE_ADDED: NOTHING,
	DIRECTIVE_LOCATION_ADDED: NOTHING,
	OPTIONAL_DIRECTIVE_ARG_ADDED: NOTHING,
	FIELD_CHANGED_KIND_SAFE: NOTHING,
	ARG_CHANGED_KIND_SAFE: NOTHING,
	ARG_DEFAULT_VALUE_ADDED: NOTHING,
	INPUT_FIELD_DEFAULT_VALUE_ADDED: NOTHING,
};

/** The hint for a change type; a type this table does not know yet gets a general one. */
export function changeFixFor(type: string): string {
	return Object.hasOwn(FIXES, type)
		? FIXES[type as SchemaChange['type']]
		: 'Check the operations clients send against the new schema before it is served.';
}
