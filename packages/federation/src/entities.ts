import {
	type ConstDirectiveNode,
	type DefinitionNode,
	type DocumentNode,
	Kind,
	parse,
	type SelectionSetNode,
	type TypeNode,
} from 'graphql';
import { argument, type FederationLink } from './link';
import type { ReferenceRegistry } from './registry';
import { errorAt } from './source';

/** An object or interface type of the document, its definition and extensions merged. */
type KeyedType = {
	readonly name: string;
	readonly isInterface: boolean;
	/** The named type of each field. */
	readonly fields: Map<string, string>;
	readonly directives: ConstDirectiveNode[];
};

/** The entities of a subgraph: the types `_entities` resolves here. */
export type Entities = {
	/** Object types with a resolvable `@key`, in document order: the members of `_Entity`. */
	readonly objects: readonly string[];
	/** Interfaces with a resolvable `@key` (entity interfaces, federation v2.3). */
	readonly interfaces: readonly string[];
	/** The first resolvable `@key` of each entity, for an error's position. */
	readonly keys: ReadonlyMap<string, ConstDirectiveNode>;
};

function namedType(type: TypeNode): string {
	return type.kind === Kind.NAMED_TYPE ? type.name.value : namedType(type.type);
}

/** Every object and interface type, with the fields and directives of its extensions. */
function keyedTypes(document: DocumentNode): Map<string, KeyedType> {
	const types = new Map<string, KeyedType>();
	for (const definition of document.definitions) {
		if (
			definition.kind !== Kind.OBJECT_TYPE_DEFINITION &&
			definition.kind !== Kind.OBJECT_TYPE_EXTENSION &&
			definition.kind !== Kind.INTERFACE_TYPE_DEFINITION &&
			definition.kind !== Kind.INTERFACE_TYPE_EXTENSION
		) {
			continue;
		}
		const name = definition.name.value;
		const type = types.get(name) ?? {
			name,
			isInterface: definition.kind.startsWith('Interface'),
			fields: new Map<string, string>(),
			directives: [],
		};
		types.set(name, type);
		for (const field of definition.fields ?? []) {
			type.fields.set(field.name.value, namedType(field.type));
		}
		type.directives.push(...(definition.directives ?? []));
	}
	return types;
}

/** Checks that every field a key selects exists, following nested selections into their type. */
function assertKeyFields(
	key: ConstDirectiveNode,
	selectionSet: SelectionSetNode,
	type: KeyedType,
	types: ReadonlyMap<string, KeyedType>,
	written: string,
): void {
	for (const selection of selectionSet.selections) {
		if (selection.kind !== Kind.FIELD) {
			throw errorAt(
				argument(key, 'fields'),
				`@${key.name.value}(fields: "${written}") is not a list of fields. A key names fields of ${type.name}, such as "id" or "id organization { id }", without fragments.`,
			);
		}
		const field = selection.name.value;
		// a meta field every type has; not one the document declares
		if (field === '__typename') continue;
		const fieldType = type.fields.get(field);
		if (fieldType === undefined) {
			throw errorAt(
				argument(key, 'fields'),
				`@${key.name.value}(fields: "${written}") names the field "${field}", which ${type.name} does not have. Add ${type.name}.${field} to this subgraph (with @external if another subgraph resolves it), or fix the key.`,
			);
		}
		const nested = types.get(fieldType);
		if (selection.selectionSet && nested) {
			assertKeyFields(key, selection.selectionSet, nested, types, written);
		}
	}
}

/** Whether a `@key` application is resolvable here, after checking its fields. */
function readKey(
	key: ConstDirectiveNode,
	type: KeyedType,
	types: ReadonlyMap<string, KeyedType>,
): boolean {
	const fields = argument(key, 'fields');
	const example = `@${key.name.value}(fields: "id")`;
	if (fields?.kind !== Kind.STRING) {
		throw errorAt(
			fields ?? key,
			`@${key.name.value} on ${type.name} takes the key's fields as a string, such as ${example}.`,
		);
	}
	let selectionSet: SelectionSetNode;
	try {
		const [operation] = parse(`{ ${fields.value} }`, {
			noLocation: true,
		}).definitions as readonly DefinitionNode[];
		if (operation?.kind !== Kind.OPERATION_DEFINITION) throw new Error();
		if (operation.selectionSet.selections.length === 0) throw new Error();
		selectionSet = operation.selectionSet;
	} catch (cause) {
		throw errorAt(
			fields,
			`@${key.name.value}(fields: "${fields.value}") on ${type.name} is not a valid selection of fields. Write field names separated by spaces, with braces for the fields of a nested object, such as ${example} or @${key.name.value}(fields: "id organization { id }").`,
			{ cause },
		);
	}
	assertKeyFields(key, selectionSet, type, types, fields.value);
	const resolvable = argument(key, 'resolvable');
	return !(resolvable?.kind === Kind.BOOLEAN && resolvable.value === false);
}

/**
 * Reads the `@key`s of the document (under the name the link gives the
 * directive) and returns its entities: the types with a key that is not
 * `resolvable: false`. An `@interfaceObject` type is an object type with a
 * key, so it is one of them.
 * @throws {GraxiaConfigError} for a key that is not a selection of fields, or
 * names a field its type does not have, with the file, line and column.
 */
export function collectEntities(
	document: DocumentNode,
	link: FederationLink,
): Entities {
	const keyName = link.nameOf('@key');
	const types = keyedTypes(document);
	const objects: string[] = [];
	const interfaces: string[] = [];
	const keys = new Map<string, ConstDirectiveNode>();
	for (const type of types.values()) {
		for (const directive of type.directives) {
			if (directive.name.value !== keyName) continue;
			if (readKey(directive, type, types) && !keys.has(type.name)) {
				keys.set(type.name, directive);
				(type.isInterface ? interfaces : objects).push(type.name);
			}
		}
	}
	return { objects, interfaces, keys };
}

/**
 * Checks the reference resolvers against the entities: each entity has one,
 * and none is given for a type that is not an entity.
 * @throws {GraxiaConfigError} naming the type; a missing resolver is reported
 * at the type's `@key`, with the file, line and column.
 */
export function assertReferenceResolvers(
	entities: Entities,
	registry: ReferenceRegistry,
): void {
	for (const [name, key] of entities.keys) {
		if (registry.has(name)) continue;
		throw errorAt(
			key,
			`${name} is an entity of this subgraph (its @${key.name.value} is resolvable) and has no reference resolver. Add ${name}.__resolveReference(reference, ctx, info), or the batched ${name}.__resolveReferences(references, ctx, info), to the resolvers; or write @${key.name.value}(fields: ..., resolvable: false) if this subgraph only references ${name}.`,
		);
	}
	for (const [name, entry] of registry) {
		if (entities.keys.has(name)) continue;
		const key =
			entry.kind === 'one' ? '__resolveReference' : '__resolveReferences';
		throw errorAt(
			undefined,
			`Resolver ${name}.${key} is defined but ${name} is not an entity of this subgraph: it needs a type ${name} with a resolvable @key in the type definitions.`,
		);
	}
}

/**
 * `union _Entity` and `_entities(representations: [_Any!]!): [_Entity]!` on
 * the query root, each only when the document does not declare it, and only
 * when there is an object entity to put in the union.
 */
export function entityDefinitions(
	document: DocumentNode,
	query: string,
	entities: Entities,
): readonly DefinitionNode[] {
	if (entities.objects.length === 0) return [];
	let hasUnion = false;
	let hasField = false;
	for (const definition of document.definitions) {
		if (
			definition.kind === Kind.UNION_TYPE_DEFINITION &&
			definition.name.value === '_Entity'
		) {
			hasUnion = true;
		}
		if (
			(definition.kind === Kind.OBJECT_TYPE_DEFINITION ||
				definition.kind === Kind.OBJECT_TYPE_EXTENSION) &&
			definition.name.value === query
		) {
			hasField ||= (definition.fields ?? []).some(
				(field) => field.name.value === '_entities',
			);
		}
	}
	const sdl = [
		hasUnion ? '' : `union _Entity = ${entities.objects.join(' | ')}`,
		hasField
			? ''
			: `extend type ${query} { _entities(representations: [_Any!]!): [_Entity]! }`,
	]
		.join('\n')
		.trim();
	return sdl ? parse(sdl, { noLocation: true }).definitions : [];
}
