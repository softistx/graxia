import { describe, expect, test } from 'bun:test';
import {
	computeOperationCost,
	createGraxia,
	GraxiaConfigError,
} from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { type DocumentNode, graphqlSync, parse, print, Source } from 'graphql';
import { createSubgraphSchema } from './create-subgraph-schema';
import {
	elementNames,
	FEDERATION_VERSIONS,
	type FederationVersion,
} from './directives';

const link = (version: FederationVersion, imports: string) =>
	`extend schema @link(url: "https://specs.apollo.dev/federation/${version}", import: [${imports}])`;

const sdlOf = (schema: ReturnType<ReturnType<typeof createSubgraphSchema>>) => {
	const result = graphqlSync({ schema, source: '{ _service { sdl } }' });
	expect(result.errors).toBeUndefined();
	return (result.data as { _service: { sdl: string } })._service.sdl;
};

/** A reference resolver for each named entity, so a document with a resolvable `@key` builds. */
const references = (entities: readonly string[]) =>
	Object.fromEntries(
		entities.map((name) => [
			name,
			{ __resolveReference: (reference: unknown) => reference },
		]),
	);

const build = (
	typeDefs: string | Source | DocumentNode | readonly (string | Source)[],
	entities: readonly string[] = [],
) =>
	createSubgraphSchema()({
		typeDefs,
		resolvers: references(entities),
		incremental: false,
	});

/** The message of the `GraxiaConfigError` a build throws. */
const refusal = (
	typeDefs: string | Source | DocumentNode | readonly (string | Source)[],
) => {
	try {
		build(typeDefs);
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('expected a GraxiaConfigError');
};

describe('SDL round trip per federation version', () => {
	for (const version of FEDERATION_VERSIONS) {
		test(`${version}: every element imported, _service.sdl is the document as written`, () => {
			const names = elementNames(version);
			const has = (name: string) => names.includes(name);
			const written = `
				${link(version, names.map((name) => `"${name}"`).join(', '))}
				type Query { product(id: ID!): Product }
				type Product @key(fields: "id") @key(fields: "sku", resolvable: false) ${has('@authenticated') ? '@authenticated' : ''} {
					id: ID!
					sku: String! @shareable @tag(name: "public")
					weight: Int @external
					shipping: Int @requires(fields: "weight")
					secret: String @inaccessible ${has('@policy') ? '@policy(policies: [["admin"]])' : ''}
					owner: User @provides(fields: "name") ${has('@requiresScopes') ? '@requiresScopes(scopes: [["read:user"]])' : ''}
					price: Int @override(from: "legacy"${version >= 'v2.7' ? ', label: "percent(5)"' : ''})
				}
				type User @key(fields: "id") @extends ${has('@interfaceObject') ? '@interfaceObject' : ''} {
					id: ID! @external
					name: String @external
				}
			`;
			const schema = build(written, ['Product', 'User']);
			expect(sdlOf(schema)).toBe(print(parse(written)));
			// the applications survive on the built schema too
			expect(
				schema
					.getType('Product')
					?.astNode?.directives?.map((d) => d.name.value),
			).toContain('key');
			expect(schema.getDirective('key')?.isRepeatable).toBe(true);
			expect(schema.getDirective('shareable')?.isRepeatable).toBe(
				version >= 'v2.2',
			);
			expect(schema.getType('FieldSet')).toBeDefined();
			expect(schema.getType('_Any')).toBeDefined();
		});
	}

	test('v2.8 @context and @fromContext, v2.9 @cost and @listSize', () => {
		const written = `
			${link('v2.9', '"@key", "@context", "@fromContext", "@cost", "@listSize"')}
			type Query { users(first: Int): [User!]! @listSize(slicingArguments: ["first"]) }
			type User @key(fields: "id") @context(name: "user") {
				id: ID!
				currency: String @cost(weight: 3)
				price(currency: String @fromContext(field: "$user { currency }")): Int
			}
		`;
		const schema = build(written, ['User']);
		expect(sdlOf(schema)).toBe(print(parse(written)));
		expect(schema.getType('federation__ContextFieldValue')).toBeDefined();
	});

	test('served through graxia with the default incremental directives', async () => {
		const typeDefs = `${link('v2.3', '"@key"')} type Query { ok: Boolean } type P @key(fields: "id") { id: ID! }`;
		const schema = createSubgraphSchema<{ n: number }>()({
			typeDefs,
			resolvers: {
				Query: { ok: (_parent, _args, ctx) => ctx.n === 1 },
				P: { __resolveReference: (reference) => reference },
			},
		});
		expect(schema.getDirective('defer')).toBeDefined();
		const client = createTestClient(
			createGraxia({ schema, context: () => ({ n: 1 }), onUnexpected: false }),
		);
		const result = await client.query<{
			ok: boolean;
			_service: { sdl: string };
		}>('{ ok _service { sdl } }');
		expect(result.data?.ok).toBe(true);
		expect(result.data?._service.sdl).toBe(print(parse(typeDefs)));
	});

	test('several sources are one document; a mutation-only subgraph gets its Query', () => {
		const schema = build(
			[
				link('v2.0', '"@key"'),
				'type Mutation { rename(id: ID!): P }',
				'type P @key(fields: "id") { id: ID! }',
			],
			['P'],
		);
		expect(schema.getQueryType()?.getFields()).toHaveProperty('_service');
		expect(sdlOf(schema)).not.toContain('_service');
		expect(sdlOf(schema)).toContain('type Mutation');
	});

	test('"extend type Query" alone and a renamed query root', () => {
		const extended = build(
			`${link('v2.0', '"@key"')} extend type Query { ok: Boolean }`,
		);
		expect(Object.keys(extended.getQueryType()?.getFields() ?? {})).toEqual([
			'_service',
			'ok',
		]);
		const renamed = build(
			`schema @link(url: "https://specs.apollo.dev/federation/v2.0") { query: Root } type Root { ok: Boolean }`,
		);
		expect(renamed.getQueryType()?.name).toBe('Root');
		expect(sdlOf(renamed)).toContain('schema @link');
	});

	test('definitions the document declares itself are kept, not doubled', () => {
		const schema = build(
			`
			${link('v2.0', '"@key"')}
			directive @key(fields: FieldSet!, resolvable: Boolean = true) repeatable on OBJECT | INTERFACE
			scalar FieldSet
			scalar _Any
			type _Service { sdl: String! }
			type Query { _service: _Service! }
			type P @key(fields: "id") { id: ID! }
		`,
			['P'],
		);
		expect(sdlOf(schema)).toContain('directive @key');
	});
});

describe('names: imports, renames and prefixes', () => {
	test('what is not imported carries the federation__ prefix', () => {
		const schema = build(
			`
			${link('v2.5', '"@key"')}
			type Query { ok: Boolean @federation__shareable }
			type P @key(fields: "id") @federation__requiresScopes(scopes: [["a"]]) { id: ID! }
		`,
			['P'],
		);
		expect(schema.getDirective('shareable')).toBeUndefined();
		expect(schema.getDirective('federation__shareable')).toBeDefined();
		expect(schema.getType('federation__Scope')).toBeDefined();
		expect(schema.getType('federation__FieldSet')).toBeDefined();
		expect(schema.getType('FieldSet')).toBeUndefined();
	});

	test('an import renamed with as:', () => {
		const schema = build(
			`
			extend schema @link(
				url: "https://specs.apollo.dev/federation/v2.3"
				import: [{ name: "@key", as: "@primaryKey" }, { name: "FieldSet", as: "Fields" }, "@shareable"]
			)
			type Query { ok: Boolean @shareable }
			type P @primaryKey(fields: "id") { id: ID! }
		`,
			['P'],
		);
		expect(schema.getDirective('primaryKey')?.args[0]?.type.toString()).toBe(
			'Fields!',
		);
		expect(schema.getDirective('key')).toBeUndefined();
		expect(schema.getDirective('federation__key')).toBeUndefined();
	});

	test('a link renamed with as: prefixes with that name', () => {
		const schema = build(
			`
			extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", as: "fed", import: ["@key"])
			type Query { ok: Boolean @fed__shareable }
			type P @key(fields: "id") { id: ID! }
		`,
			['P'],
		);
		expect(schema.getDirective('fed__shareable')).toBeDefined();
		expect(schema.getType('fed__FieldSet')).toBeDefined();
		expect(schema.getDirective('federation__shareable')).toBeUndefined();
	});

	test('@composeDirective and a custom @link pass through to the SDL', () => {
		const written = `
			extend schema
				@link(url: "https://specs.apollo.dev/federation/v2.1", import: ["@key", "@composeDirective"])
				@link(url: "https://example.org/audit/v1.0", import: ["@audited"])
				@composeDirective(name: "@audited")
			directive @audited(by: String) on FIELD_DEFINITION
			type Query { ok: Boolean @audited(by: "me") }
		`;
		const sdl = sdlOf(build(written));
		expect(sdl).toBe(print(parse(written)));
		expect(sdl).toContain('@composeDirective(name: "@audited")');
		expect(sdl).toContain('https://example.org/audit/v1.0');
	});

	test('a DocumentNode is taken as written', () => {
		const written = parse(
			`${link('v2.3', '"@key"')} type Query { product: Product } type Product @key(fields: "id") { id: ID! }`,
		);
		const schema = build(written, ['Product']);
		expect(sdlOf(schema)).toBe(print(written));
		expect(schema.getDirective('key')).toBeDefined();
	});

	test("core's cost limit reads a federation @cost imported at v2.9", () => {
		const schema = build(`
			${link('v2.9', '"@key", "@cost", "@listSize"')}
			type Query {
				cheap: Int
				dear: Int @cost(weight: 7)
				many: [Item!]! @listSize(assumedSize: 5)
			}
			type Item { id: ID! }
		`);
		const costOf = (source: string) =>
			computeOperationCost({ schema, document: parse(source) });
		expect(costOf('{ dear }') - costOf('{ cheap }')).toBe(7);
		expect(costOf('{ many { id } }')).toBeGreaterThan(costOf('{ cheap }'));
	});

	test("@cost without an import stays graxia's own directive", () => {
		const schema = build(
			`${link('v2.0', '"@key"')} type Query { ok: Boolean @cost(weight: 2) }`,
		);
		expect(schema.getDirective('cost')).toBeDefined();
	});

	test('_service.sdl defines the @cost and @listSize a document applies without importing them', () => {
		const sdl = sdlOf(
			build(
				`${link('v2.0', '"@key"')} type Query { ok: Boolean @cost(weight: 2) }`,
			),
		);
		expect(sdl).toContain('directive @cost(weight: Int!) on');
		expect(sdl).not.toContain('directive @listSize');
	});

	test('_service.sdl adds no definition for an imported or a declared @cost', () => {
		const imported = `${link('v2.9', '"@key", "@cost"')} type Query { ok: Boolean @cost(weight: 2) }`;
		expect(sdlOf(build(imported))).toBe(print(parse(imported)));
		const declared = `${link('v2.0', '"@key"')} directive @cost(weight: Int!) on FIELD_DEFINITION type Query { ok: Boolean @cost(weight: 2) }`;
		expect(sdlOf(build(declared))).toBe(print(parse(declared)));
	});
});

describe('errors name the file, the line and the column', () => {
	const file = (body: string) => new Source(body, 'products.graphql');

	test('a syntax error', () => {
		expect(refusal(file('type Query {\n  ok: \n}'))).toBe(
			'products.graphql:3:1: Syntax Error: Expected Name, found "}".',
		);
		expect(refusal(['type Query { ok: Boolean }', 'type {'])).toStartWith(
			'typeDefs[1]:1:6: Syntax Error',
		);
		expect(refusal('type {')).toStartWith('typeDefs:1:6: Syntax Error');
	});

	test('a Source with a locationOffset reports the position in its file', () => {
		const embedded = new Source('type {', 'schema.ts', { line: 10, column: 5 });
		expect(refusal(embedded)).toStartWith('schema.ts:10:10: Syntax Error');
	});

	test('no federation @link', () => {
		expect(refusal('type Query { ok: Boolean }')).toStartWith(
			'typeDefs: The type definitions have no federation @link',
		);
		expect(
			refusal([file('type Query { ok: Boolean }'), 'type A { id: ID }']),
		).toStartWith(
			'products.graphql: The type definitions have no federation @link',
		);
	});

	test('a document parsed without locations gives the message alone', () => {
		const bare = (sdl: string) => refusal(parse(sdl, { noLocation: true }));
		expect(bare('type Query { ok: Boolean }')).toStartWith(
			'The type definitions have no federation @link',
		);
		expect(
			bare(`${link('v2.0', '"@key"')} type Query { ok: Boolean @shareable }`),
		).toStartWith('@shareable is not imported by the federation @link.');
	});

	test('a federation url with a trailing slash is a version error', () => {
		expect(
			refusal(
				file(
					'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9/")\ntype Query { ok: Boolean }',
				),
			),
		).toStartWith(
			'products.graphql:1:26: Unknown federation version "v2.9/" in @link',
		);
		expect(
			refusal(
				'extend schema @link(url: "https://specs.apollo.dev/federation") type Query { ok: Boolean }',
			),
		).toContain('Unknown federation version ""');
	});

	test('an "as" of the link that is not a GraphQL name', () => {
		expect(
			refusal(
				file(
					'extend schema\n  @link(url: "https://specs.apollo.dev/federation/v2.3", as: "1fed")\ntype Query { ok: Boolean }',
				),
			),
		).toBe(
			'products.graphql:2:62: The "as" of the federation @link must be a GraphQL name, such as "fed".',
		);
	});

	test('two imports renamed to one name', () => {
		expect(
			refusal(
				file(
					`${link('v2.0', '{ name: "@key", as: "@x" },\n{ name: "@shareable", as: "@x" }')}\ntype Query { ok: Boolean }`,
				),
			),
		).toBe(
			'products.graphql:2:1: "@key" and "@shareable" are both imported as "@x". Give each its own name.',
		);
		// a directive and a type do not share a namespace
		build(
			`${link('v2.0', '{ name: "@key", as: "@Same" }, { name: "FieldSet", as: "Same" }')} type Query { ok: Boolean }`,
		);
	});

	test('an unknown version', () => {
		expect(
			refusal(
				file(
					'extend schema\n  @link(url: "https://specs.apollo.dev/federation/v2.99")\ntype Query { ok: Boolean }',
				),
			),
		).toBe(
			'products.graphql:2:14: Unknown federation version "v2.99" in @link (the url ends with the version, without a trailing slash). This version of @softistx/graxia-federation knows v2.0 to v2.9: link one of them.',
		);
	});

	test('a second federation @link', () => {
		expect(
			refusal(
				file(
					`${link('v2.0', '"@key"')}\n${link('v2.1', '"@shareable"')}\ntype Query { ok: Boolean }`,
				),
			),
		).toStartWith('products.graphql:2:15: A subgraph links the federation');
	});

	test('an import from a later version, and one no version has', () => {
		expect(
			refusal(
				file(
					`${link('v2.0', '"@key",\n "@interfaceObject"')}\ntype Query { ok: Boolean }`,
				),
			),
		).toBe(
			'products.graphql:2:2: "@interfaceObject" needs federation v2.3 or later, and this @link asks for v2.0. Raise the version in the url.',
		);
		expect(
			refusal(file(`${link('v2.0', '"key"')} type Query { ok: Boolean }`)),
		).toStartWith(
			'products.graphql:1:79: "key" is not part of federation v2.0. It has: @key, @requires',
		);
	});

	test('a malformed import or rename', () => {
		expect(
			refusal(file(`${link('v2.0', '42')} type Query { ok: Boolean }`)),
		).toStartWith('products.graphql:1:79: An @link import is a string');
		expect(
			refusal(
				file(
					`${link('v2.0', '{ name: "@key", as: "pk" }')} type Query { ok: Boolean }`,
				),
			),
		).toStartWith(
			'products.graphql:1:99: The "as" of the directive "@key" must be a directive name starting with "@"',
		);
		expect(
			refusal(
				file(
					`${link('v2.0', '{ name: "FieldSet", as: "@Fields" }')} type Query { ok: Boolean }`,
				),
			),
		).toContain('The "as" of the type "FieldSet" must be a type name');
	});

	test('a federation directive used without its import', () => {
		expect(
			refusal(
				file(
					`${link('v2.0', '"@key"')}\ntype Query {\n  ok: Boolean @shareable\n}`,
				),
			),
		).toBe(
			'products.graphql:3:15: @shareable is not imported by the federation @link. Add "@shareable" to its import list, or write @federation__shareable.',
		);
	});

	test('a federation directive of a later version', () => {
		expect(
			refusal(
				file(
					`${link('v2.0', '"@key"')}\ntype Query { ok: Boolean }\ntype P @federation__interfaceObject { id: ID }`,
				),
			),
		).toBe(
			'products.graphql:3:8: @federation__interfaceObject needs federation v2.3 or later, and the @link asks for v2.0. Raise the version in the url.',
		);
	});

	test('a later-version directive under a renamed namespace', () => {
		expect(
			refusal(
				file(
					'extend schema @link(url: "https://specs.apollo.dev/federation/v2.0", as: "fed")\ntype Query { ok: Boolean }\ntype P @fed__interfaceObject { id: ID }',
				),
			),
		).toBe(
			'products.graphql:3:8: @fed__interfaceObject needs federation v2.3 or later, and the @link asks for v2.0. Raise the version in the url.',
		);
	});

	test('@composeDirective naming an undeclared directive, or without "@"', () => {
		const head =
			'extend schema @link(url: "https://specs.apollo.dev/federation/v2.1", import: ["@composeDirective"])';
		expect(
			refusal(
				file(
					`${head}\nextend schema @composeDirective(name: "@audited")\ntype Query { ok: Boolean }`,
				),
			),
		).toStartWith(
			'products.graphql:2:39: @composeDirective(name: "@audited") names a directive the type definitions do not declare.',
		);
		expect(
			refusal(
				file(
					`${head}\nextend schema @composeDirective(name: "audited")\ntype Query { ok: Boolean }`,
				),
			),
		).toStartWith('products.graphql:2:39: @composeDirective takes the name');
	});

	test('what createSchema refuses is still a GraxiaConfigError', () => {
		expect(
			refusal(`${link('v2.0', '"@key"')} type Query { ok: Missing }`),
		).toContain('Unknown type "Missing"');
		expect(() =>
			createSubgraphSchema()({
				typeDefs: `${link('v2.0', '"@key"')} type Query { ok: Boolean }`,
				resolvers: { Query: { nope: () => 1 } },
			}),
		).toThrow(GraxiaConfigError);
	});
});
