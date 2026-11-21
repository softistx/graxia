import { GraxiaConfigError } from '@softistx/graxia';
import {
	type ConstDirectiveNode,
	type ConstValueNode,
	type DocumentNode,
	Kind,
} from 'graphql';
import {
	elementNames,
	elementSince,
	FEDERATION_IDENTITY,
	FEDERATION_VERSIONS,
	type FederationVersion,
	LATEST_FEDERATION_VERSION,
} from './directives';
import { errorAt, sourceNameOf } from './source';

/** What the federation `@link` of a subgraph asks for. */
export type FederationLink = {
	/** The version in the url. */
	readonly version: FederationVersion;
	/** The prefix of what is not imported: `federation`, or the link's `as:`. */
	readonly namespace: string;
	/**
	 * The name an element has in this schema: `nameOf('@key')` is `key` when
	 * imported, the `as:` of its import when renamed, `federation__key`
	 * otherwise; `nameOf('FieldSet')` follows the same rule for a type.
	 */
	readonly nameOf: (element: string) => string;
};

const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;
const EXAMPLE = `extend schema @link(url: "${FEDERATION_IDENTITY}/${LATEST_FEDERATION_VERSION}", import: ["@key"])`;

/** Every `@link` applied to the schema definition or one of its extensions. */
function linksOf(document: DocumentNode): readonly ConstDirectiveNode[] {
	return document.definitions.flatMap((definition) =>
		definition.kind === Kind.SCHEMA_DEFINITION ||
		definition.kind === Kind.SCHEMA_EXTENSION
			? (definition.directives ?? []).filter(
					(directive) => directive.name.value === 'link',
				)
			: [],
	);
}

/** The value of one argument of a directive application. */
export function argument(
	link: ConstDirectiveNode,
	name: string,
): ConstValueNode | undefined {
	return link.arguments?.find((arg) => arg.name.value === name)?.value;
}

/** The version part of a federation url (`v2.3`, or whatever follows the identity); `undefined` for another specification. */
function federationVersionIn(url: string): string | undefined {
	if (url === FEDERATION_IDENTITY) return '';
	return url.startsWith(`${FEDERATION_IDENTITY}/`)
		? url.slice(FEDERATION_IDENTITY.length + 1)
		: undefined;
}

function versionOf(
	link: ConstDirectiveNode,
	version: string,
): FederationVersion {
	if ((FEDERATION_VERSIONS as readonly string[]).includes(version)) {
		return version as FederationVersion;
	}
	throw errorAt(
		argument(link, 'url'),
		`Unknown federation version "${version}" in @link (the url ends with the version, without a trailing slash). This version of @softistx/graxia-federation knows ${FEDERATION_VERSIONS[0]} to ${LATEST_FEDERATION_VERSION}: link one of them.`,
	);
}

function namespaceOf(link: ConstDirectiveNode): string {
	const as = argument(link, 'as');
	if (!as) return 'federation';
	if (as.kind !== Kind.STRING || !NAME.test(as.value)) {
		throw errorAt(
			as,
			'The "as" of the federation @link must be a GraphQL name, such as "fed".',
		);
	}
	return as.value;
}

/** One entry of `import:`, a string or `{ name, as }`, as `[element, local name]`. */
function readImport(
	item: ConstValueNode,
	version: FederationVersion,
): readonly [string, string] {
	let name: ConstValueNode | undefined = item;
	let as: ConstValueNode | undefined;
	if (item.kind === Kind.OBJECT) {
		name = item.fields.find((field) => field.name.value === 'name')?.value;
		as = item.fields.find((field) => field.name.value === 'as')?.value;
	}
	if (name?.kind !== Kind.STRING || (as && as.kind !== Kind.STRING)) {
		throw errorAt(
			item,
			'An @link import is a string such as "@key", or an object such as { name: "@key", as: "@primaryKey" }.',
		);
	}
	const element = name.value;
	if (!elementNames(version).includes(element)) {
		const since = elementSince(element);
		throw errorAt(
			name,
			since
				? `"${element}" needs federation ${since} or later, and this @link asks for ${version}. Raise the version in the url.`
				: `"${element}" is not part of federation ${version}. It has: ${elementNames(version).join(', ')}.`,
		);
	}
	if (!as) return [element, element.replace(/^@/, '')];
	const directive = element.startsWith('@');
	const local = directive ? as.value.replace(/^@/, '') : as.value;
	if (as.value.startsWith('@') !== directive || !NAME.test(local)) {
		throw errorAt(
			as,
			directive
				? `The "as" of the directive "${element}" must be a directive name starting with "@", such as "@my${element[1]?.toUpperCase()}${element.slice(2)}".`
				: `The "as" of the type "${element}" must be a type name without "@", such as "My${element}".`,
		);
	}
	return [element, local];
}

function readImports(
	link: ConstDirectiveNode,
	version: FederationVersion,
): ReadonlyMap<string, string> {
	const value = argument(link, 'import');
	if (!value || value.kind === Kind.NULL) return new Map();
	const items = value.kind === Kind.LIST ? value.values : [value];
	const imports = new Map<string, string>();
	/** The element behind each local name; a directive and a type may share one. */
	const taken = new Map<string, string>();
	for (const item of items) {
		const [element, local] = readImport(item, version);
		const shown = element.startsWith('@') ? `@${local}` : local;
		const other = taken.get(shown);
		if (other !== undefined && other !== element) {
			throw errorAt(
				item,
				`"${other}" and "${element}" are both imported as "${shown}". Give each its own name.`,
			);
		}
		taken.set(shown, element);
		imports.set(element, local);
	}
	return imports;
}

/**
 * Reads the federation `@link` of a subgraph document: its version, its
 * `as:` namespace and its imports with their renames. A `@link` to another
 * specification is left alone.
 * @throws {GraxiaConfigError} when there is no federation `@link`, more than
 * one, an unknown version, or an import the version does not have; the
 * message starts with the file, line and column.
 */
export function readFederationLink(document: DocumentNode): FederationLink {
	const found = linksOf(document).flatMap((link) => {
		const url = argument(link, 'url');
		const version =
			url?.kind === Kind.STRING ? federationVersionIn(url.value) : undefined;
		return version === undefined ? [] : [{ link, version }];
	});
	const [first, second] = found;
	if (!first) {
		const file = sourceNameOf(document);
		throw new GraxiaConfigError(
			`${file ? `${file}: ` : ''}The type definitions have no federation @link, so this is not a federation v2 subgraph (federation v1 schemas are not supported). Add: ${EXAMPLE}`,
		);
	}
	if (second) {
		throw errorAt(
			second.link,
			'A subgraph links the federation specification once; this is a second federation @link. Merge its imports into the first.',
		);
	}
	const version = versionOf(first.link, first.version);
	const namespace = namespaceOf(first.link);
	const imports = readImports(first.link, version);
	return {
		version,
		namespace,
		nameOf: (element) =>
			imports.get(element) ?? `${namespace}__${element.replace(/^@/, '')}`,
	};
}
