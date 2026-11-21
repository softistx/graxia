import {
	type ConstDirectiveNode,
	type ConstValueNode,
	type DocumentNode,
	Kind,
	visit,
} from 'graphql';
import {
	elementNames,
	elementSince,
	FEDERATION_IDENTITY,
	FEDERATION_VERSIONS,
	type FederationVersion,
	LATEST_FEDERATION_VERSION,
} from './directives';
import { errorAt } from './source';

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

function argument(
	link: ConstDirectiveNode,
	name: string,
): ConstValueNode | undefined {
	return link.arguments?.find((arg) => arg.name.value === name)?.value;
}

/** `https://specs.apollo.dev/federation/v2.3` → identity and version; `undefined` for anything else than such a url. */
function splitUrl(
	url: string,
): { identity: string; version: string } | undefined {
	const cut = url.lastIndexOf('/');
	if (cut === -1) return undefined;
	return { identity: url.slice(0, cut), version: url.slice(cut + 1) };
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
		`Unknown federation version "${version}" in @link. This version of @softistx/graxia-federation knows ${FEDERATION_VERSIONS[0]} to ${LATEST_FEDERATION_VERSION}: link one of them.`,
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
	return new Map(items.map((item) => readImport(item, version)));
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
		const parts = url?.kind === Kind.STRING ? splitUrl(url.value) : undefined;
		return parts?.identity === FEDERATION_IDENTITY
			? [{ link, version: parts.version }]
			: [];
	});
	const [first, second] = found;
	if (!first) {
		throw errorAt(
			undefined,
			`The type definitions have no federation @link, so this is not a federation v2 subgraph (federation v1 schemas are not supported). Add: ${EXAMPLE}`,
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

/** `@cost` and `@listSize` without an import are graxia's own directives. */
const CORE_OWNED = new Set(['cost', 'listSize']);

/**
 * Refuses a federation directive the document applies under a name the
 * `@link` does not give it: not imported, or from a later version. graphql
 * would only say `Unknown directive`, without a position.
 * @throws {GraxiaConfigError} with the file, line and column of the application.
 */
export function assertFederationDirectivesAvailable(
	document: DocumentNode,
	link: FederationLink,
): void {
	const declared = new Set(
		document.definitions.flatMap((definition) =>
			definition.kind === Kind.DIRECTIVE_DEFINITION
				? [definition.name.value]
				: [],
		),
	);
	const available = new Set(
		elementNames(link.version)
			.filter((element) => element.startsWith('@'))
			.map(link.nameOf),
	);
	const prefix = `${link.namespace}__`;
	visit(document, {
		[Kind.DIRECTIVE]: (node) => {
			const used = node.name.value;
			if (declared.has(used) || available.has(used)) return;
			if (CORE_OWNED.has(used)) return;
			const bare = used.startsWith(prefix) ? used.slice(prefix.length) : used;
			const since = elementSince(`@${bare}`);
			if (!since) return;
			if (!elementNames(link.version).includes(`@${bare}`)) {
				throw errorAt(
					node,
					`@${used} needs federation ${since} or later, and the @link asks for ${link.version}. Raise the version in the url.`,
				);
			}
			if (bare === used) {
				throw errorAt(
					node,
					`@${used} is not imported by the federation @link. Add "@${used}" to its import list, or write @${link.nameOf(`@${used}`)}.`,
				);
			}
		},
	});
}

/**
 * Checks each `@composeDirective(name:)`: the name starts with `@` and the
 * document declares that directive. The application itself is passed through
 * to `_service.sdl` for the composer.
 * @throws {GraxiaConfigError} with the file, line and column of the application.
 */
export function assertComposeDirectives(
	document: DocumentNode,
	link: FederationLink,
): void {
	const compose = link.nameOf('@composeDirective');
	const declared = new Set(
		document.definitions.flatMap((definition) =>
			definition.kind === Kind.DIRECTIVE_DEFINITION
				? [definition.name.value]
				: [],
		),
	);
	for (const definition of document.definitions) {
		if (
			definition.kind !== Kind.SCHEMA_DEFINITION &&
			definition.kind !== Kind.SCHEMA_EXTENSION
		) {
			continue;
		}
		for (const directive of definition.directives ?? []) {
			if (directive.name.value !== compose) continue;
			const name = argument(directive, 'name');
			if (name?.kind !== Kind.STRING || !name.value.startsWith('@')) {
				throw errorAt(
					name ?? directive,
					`@${compose} takes the name of a directive with its "@", such as @${compose}(name: "@myDirective").`,
				);
			}
			if (!declared.has(name.value.slice(1))) {
				throw errorAt(
					name,
					`@${compose}(name: "${name.value}") names a directive the type definitions do not declare. Declare "directive ${name.value} on ..." and @link its specification with import: ["${name.value}"].`,
				);
			}
		}
	}
}
