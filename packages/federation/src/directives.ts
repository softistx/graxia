import {
	buildASTSchema,
	type DefinitionNode,
	type GraphQLDirective,
	Kind,
	parse,
	specifiedDirectives,
	visit,
} from 'graphql';

/** The federation versions a subgraph may `@link`, oldest first. */
export const FEDERATION_VERSIONS = [
	'v2.0',
	'v2.1',
	'v2.2',
	'v2.3',
	'v2.4',
	'v2.5',
	'v2.6',
	'v2.7',
	'v2.8',
	'v2.9',
] as const;

/** A federation version of `@link(url: "https://specs.apollo.dev/federation/<version>")`. */
export type FederationVersion = (typeof FEDERATION_VERSIONS)[number];

/** The newest federation version this package defines. */
export const LATEST_FEDERATION_VERSION: FederationVersion = 'v2.9';

/** The identity of the federation specification in a `@link` url. */
export const FEDERATION_IDENTITY = 'https://specs.apollo.dev/federation';

const ELEMENTS =
	'FIELD_DEFINITION | OBJECT | INTERFACE | UNION | ARGUMENT_DEFINITION | SCALAR | ENUM | ENUM_VALUE | INPUT_OBJECT | INPUT_FIELD_DEFINITION';
const AUTH = 'FIELD_DEFINITION | OBJECT | INTERFACE | SCALAR | ENUM';

/**
 * One element of the specification: a directive (`@key`) or a type
 * (`FieldSet`), the minor version it arrived in, and its SDL at a minor.
 */
type Element = {
	readonly name: string;
	readonly since: number;
	readonly sdl: (minor: number) => string;
};

const ELEMENT_LIST: readonly Element[] = [
	{
		name: '@key',
		since: 0,
		sdl: () =>
			'directive @key(fields: FieldSet!, resolvable: Boolean = true) repeatable on OBJECT | INTERFACE',
	},
	{
		name: '@requires',
		since: 0,
		sdl: () => 'directive @requires(fields: FieldSet!) on FIELD_DEFINITION',
	},
	{
		name: '@provides',
		since: 0,
		sdl: () => 'directive @provides(fields: FieldSet!) on FIELD_DEFINITION',
	},
	{
		name: '@external',
		since: 0,
		sdl: () =>
			'directive @external(reason: String) on OBJECT | FIELD_DEFINITION',
	},
	{
		name: '@shareable',
		since: 0,
		sdl: (minor) =>
			`directive @shareable ${minor >= 2 ? 'repeatable ' : ''}on OBJECT | FIELD_DEFINITION`,
	},
	{
		name: '@extends',
		since: 0,
		sdl: () => 'directive @extends on OBJECT | INTERFACE',
	},
	{
		name: '@override',
		since: 0,
		sdl: (minor) =>
			`directive @override(from: String!${minor >= 7 ? ', label: String' : ''}) on FIELD_DEFINITION`,
	},
	{
		name: '@inaccessible',
		since: 0,
		sdl: () => `directive @inaccessible on ${ELEMENTS}`,
	},
	{
		name: '@tag',
		since: 0,
		sdl: (minor) =>
			`directive @tag(name: String!) repeatable on ${ELEMENTS}${minor >= 3 ? ' | SCHEMA' : ''}`,
	},
	{ name: 'FieldSet', since: 0, sdl: () => 'scalar FieldSet' },
	{
		name: '@composeDirective',
		since: 1,
		sdl: () => 'directive @composeDirective(name: String) repeatable on SCHEMA',
	},
	{
		name: '@interfaceObject',
		since: 3,
		sdl: () => 'directive @interfaceObject on OBJECT',
	},
	{
		name: '@authenticated',
		since: 5,
		sdl: () => `directive @authenticated on ${AUTH}`,
	},
	{
		name: '@requiresScopes',
		since: 5,
		sdl: () => `directive @requiresScopes(scopes: [[Scope!]!]!) on ${AUTH}`,
	},
	{ name: 'Scope', since: 5, sdl: () => 'scalar Scope' },
	{
		name: '@policy',
		since: 6,
		sdl: () => `directive @policy(policies: [[Policy!]!]!) on ${AUTH}`,
	},
	{ name: 'Policy', since: 6, sdl: () => 'scalar Policy' },
	{
		name: '@context',
		since: 8,
		sdl: () =>
			'directive @context(name: String!) repeatable on INTERFACE | OBJECT | UNION',
	},
	{
		name: '@fromContext',
		since: 8,
		sdl: () =>
			'directive @fromContext(field: ContextFieldValue) on ARGUMENT_DEFINITION',
	},
	{
		name: 'ContextFieldValue',
		since: 8,
		sdl: () => 'scalar ContextFieldValue',
	},
	{
		name: '@cost',
		since: 9,
		sdl: () =>
			'directive @cost(weight: Int!) on ARGUMENT_DEFINITION | ENUM | FIELD_DEFINITION | INPUT_FIELD_DEFINITION | OBJECT | SCALAR',
	},
	{
		name: '@listSize',
		since: 9,
		sdl: () =>
			'directive @listSize(assumedSize: Int, slicingArguments: [String!], sizedFields: [String!], requireOneSlicingArgument: Boolean = true) on FIELD_DEFINITION',
	},
];

const ELEMENTS_BY_NAME = new Map(
	ELEMENT_LIST.map((element) => [element.name, element]),
);

/** `'v2.3'` → `3`. */
export function minorOf(version: FederationVersion): number {
	return Number(version.slice('v2.'.length));
}

/** The names a version defines: directives with their `@`, types without. */
export function elementNames(version: FederationVersion): readonly string[] {
	const minor = minorOf(version);
	return ELEMENT_LIST.filter((element) => element.since <= minor).map(
		(element) => element.name,
	);
}

/** The version an element arrived in, or `undefined` when no version has it. */
export function elementSince(name: string): FederationVersion | undefined {
	const element = ELEMENTS_BY_NAME.get(name);
	return element ? (`v2.${element.since}` as FederationVersion) : undefined;
}

/**
 * The definitions of a version, each under the name `nameOf` gives it:
 * `nameOf('@key')` is the directive's name in the schema (`key`,
 * `federation__key`, or a rename) and `nameOf('FieldSet')` the type's.
 */
export function federationDefinitions(
	version: FederationVersion,
	nameOf: (element: string) => string,
): readonly DefinitionNode[] {
	const minor = minorOf(version);
	const sdl = ELEMENT_LIST.filter((element) => element.since <= minor)
		.map((element) => element.sdl(minor))
		.join('\n');
	const renameType = (name: string) =>
		ELEMENTS_BY_NAME.has(name) ? nameOf(name) : name;
	return visit(parse(sdl, { noLocation: true }), {
		[Kind.DIRECTIVE_DEFINITION]: (node) => ({
			...node,
			name: { ...node.name, value: nameOf(`@${node.name.value}`) },
		}),
		[Kind.SCALAR_TYPE_DEFINITION]: (node) => ({
			...node,
			name: { ...node.name, value: renameType(node.name.value) },
		}),
		[Kind.NAMED_TYPE]: (node) => ({
			...node,
			name: { ...node.name, value: renameType(node.name.value) },
		}),
	}).definitions;
}

/** `@link` itself and its two types, which every linked schema needs. */
export const LINK_DEFINITIONS: readonly DefinitionNode[] = parse(
	`
	directive @link(url: String, as: String, for: link__Purpose, import: [link__Import]) repeatable on SCHEMA
	scalar link__Import
	enum link__Purpose { SECURITY EXECUTION }
	`,
	{ noLocation: true },
).definitions;

/**
 * `@cost` and `@listSize` are core's `costDirectives`, with the same
 * definitions: without an import these two names are graxia's own.
 */
export const CORE_OWNED: ReadonlySet<string> = new Set(['cost', 'listSize']);
const SPECIFIED = new Set(specifiedDirectives.map(({ name }) => name));

/**
 * The federation directives of a version as `GraphQLDirective` objects, under
 * their plain names (`@key`, `@shareable`…), plus `@link`: add them to the
 * `directives` of a `GraphQLSchema` you build yourself (`createSubgraphSchema`
 * adds them for you). `@cost` and `@listSize` are left out: they are graxia's
 * own `costDirectives`.
 *
 * @example
 * new GraphQLSchema({ query, directives: [...specifiedDirectives, ...federationDirectives('v2.9')] });
 */
export function federationDirectives(
	version: FederationVersion = LATEST_FEDERATION_VERSION,
): readonly GraphQLDirective[] {
	const definitions = [
		...LINK_DEFINITIONS,
		...federationDefinitions(version, (element) => element.replace(/^@/, '')),
	];
	return buildASTSchema({ kind: Kind.DOCUMENT, definitions })
		.getDirectives()
		.filter(({ name }) => !SPECIFIED.has(name) && !CORE_OWNED.has(name));
}
