import {
	type ConstDirectiveNode,
	type ConstValueNode,
	type DocumentNode,
	Kind,
} from 'graphql';

/** The specifications every supergraph links, taken out even when the `@link` is missing. */
const ALWAYS = ['link', 'join', 'inaccessible'];

/** What a supergraph adds to the schema for the router, by name. */
export interface Machinery {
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
export function machineryOf(document: DocumentNode): Machinery {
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

export function isMachineryType(name: string, machinery: Machinery): boolean {
	const prefix = prefixOf(name);
	return (
		machinery.types.has(name) ||
		(prefix !== undefined && machinery.namespaces.has(prefix))
	);
}

export function isMachineryDirective(
	name: string,
	machinery: Machinery,
): boolean {
	return (
		machinery.namespaces.has(name) ||
		machinery.directives.has(name) ||
		isMachineryType(name, machinery)
	);
}
