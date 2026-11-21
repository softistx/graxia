// The SDL cases of Apollo's subgraph compatibility suite (UPSTREAM_SUITE in
// ./upstream), ported to bun:test: every assertion the suite makes on
// `_service { sdl }`, with the suite's own regular expressions.
import { describe, expect, test } from 'bun:test';
import {
	type DocumentNode,
	Kind,
	parse,
	print,
	stripIgnoredCharacters,
} from 'graphql';
import { serviceSdl } from './client';
import { PRODUCTS_SDL } from './subgraph';

const sdl = await serviceSdl();
const normalized = stripIgnoredCharacters(sdl);

/** The `@link(...)` applications of the SDL, by the url they link. */
function links(pattern: RegExp): { version: string; imports: string[] }[] {
	const found: { version: string; imports: string[] }[] = [];
	for (const link of normalized.match(/@link\(([\s\S]+?)\)/g) ?? []) {
		const url = /url:(".+?")/.exec(link)?.[1];
		const version = url ? pattern.exec(JSON.parse(url))?.[1] : undefined;
		if (version === undefined) continue;
		const imports = /import:\[(.+?)\]/.exec(link)?.[1] ?? '';
		found.push({
			version,
			imports: imports ? imports.replaceAll('"', '').split(' ') : [],
		});
	}
	return found;
}

/** The definitions of a type, extensions included, printed in document order. */
function printed(document: DocumentNode, name: string): string[] {
	return document.definitions
		.filter(
			(definition) =>
				(definition.kind === Kind.OBJECT_TYPE_DEFINITION ||
					definition.kind === Kind.OBJECT_TYPE_EXTENSION) &&
				definition.name.value === name,
		)
		.map(print);
}

describe('_service (required)', () => {
	test('introspection: _service { sdl } holds the reference schema', () => {
		expect(sdl).toContain('type Query');
		const served = parse(sdl);
		const reference = parse(PRODUCTS_SDL);
		for (const name of [
			'CaseStudy',
			'DeprecatedProduct',
			'Product',
			'ProductDimension',
			'ProductResearch',
			'ProductVariation',
			'User',
			'Query',
			'Inventory',
		]) {
			expect(printed(served, name)).toEqual(printed(reference, name));
			expect(printed(served, name)).not.toHaveLength(0);
		}
	});

	test('the sdl is the document as written', () => {
		expect(print(parse(sdl))).toBe(print(parse(PRODUCTS_SDL)));
	});
});

describe('@link (required)', () => {
	test('one federation @link, of a version the suite knows, importing federation names only', () => {
		expect(sdl).toContain('@link');
		const federation = links(/https:\/\/specs.apollo.dev\/federation\/v(.+)/);
		expect(federation).toHaveLength(1);
		expect(federation[0]?.version).toMatch(
			/2\.0|2\.1|2\.2|2\.3|2\.4|2\.5|2\.6|2\.7/,
		);
		const known = [
			'@authenticated',
			'@composeDirective',
			'@extends',
			'@external',
			'@inaccessible',
			'@interfaceObject',
			'@key',
			'@override',
			'@policy',
			'@provides',
			'@requires',
			'@requiresScopes',
			'@shareable',
			'@tag',
			'FieldSet',
			'Scope',
			'Policy',
		];
		expect(federation[0]?.imports).not.toHaveLength(0);
		for (const name of federation[0]?.imports ?? []) {
			expect(known).toContain(name);
		}
	});
});

describe('@key in the sdl', () => {
	test('@key single: a single field @key on User', () => {
		expect(normalized).toMatch(
			/type User(@extends|@federation__extends)?(@key|@federation__key)\(fields:"email"( resolvable:true)?\)/,
		);
	});

	test('@key multiple: a multiple field @key on DeprecatedProduct', () => {
		expect(normalized).toMatch(
			/type DeprecatedProduct(@key|@federation__key)\(fields:"sku package"/,
		);
	});

	test('@key composite: a composite object @key on ProductResearch', () => {
		expect(normalized).toMatch(
			/type ProductResearch(@key|@federation__key)\(fields:"study { caseNumber }"/,
		);
	});

	test('repeatable @key: three @key directives on Product', () => {
		expect(normalized).toMatch(
			/type Product.*(@key|@federation__key)\(fields:"id"( resolvable:true)?\).*\{/,
		);
		// ends on a field only Product has, or DeprecatedProduct's key would match
		expect(normalized).toMatch(
			/type Product.*(@key|@federation__key)\(fields:"sku package"( resolvable:true)?\).*variation/,
		);
		expect(normalized).toMatch(
			/type Product.*(@key|@federation__key)\(fields:"sku variation { id }"( resolvable:true)?\).*\{/,
		);
	});
});

describe('the other directives in the sdl', () => {
	test('@requires', () => {
		expect(normalized).toMatch(
			/averageProductsCreatedPerYear:Int(@requires|@federation__requires)\(fields:"totalProductsCreated yearsOfEmployment"\)/,
		);
	});

	test('@provides', () => {
		expect(normalized).toMatch(
			/createdBy:User(@provides|@federation__provides)\(fields:"totalProductsCreated"\)/,
		);
	});

	test('@shareable', () => {
		expect(normalized).toMatch(
			/type ProductDimension(@shareable|@federation__shareable)/,
		);
	});

	test('@tag', () => {
		expect(normalized).not.toContain('@federation__tag');
		expect(normalized).toContain('@tag(name:"internal")');
	});

	test('@override', () => {
		expect(normalized).toMatch(
			/(@override|@federation__override)\(from:"users"\)/,
		);
	});

	test('@inaccessible', () => {
		expect(normalized).not.toContain('@federation__inaccessible');
		expect(normalized).toContain('unit:String@inaccessible');
	});

	test('@composeDirective: the custom @link, its application and the directive it composes', () => {
		const custom = links(/https:\/\/myspecs.dev\/myCustomDirective\/v(.+)/);
		expect(custom).toEqual([{ version: '1.0', imports: ['@custom'] }]);
		expect(normalized).toMatch(
			/schema.*(@composeDirective|@federation__composeDirective)\(name:.*"@custom"\)/,
		);
		expect(normalized).toMatch(/directive.*@custom on OBJECT/);
		expect(normalized).toMatch(/type Product.*@custom.*\{/);
	});

	test('@interfaceObject: an entity type marked @interfaceObject', () => {
		expect(normalized).toMatch(
			/type Inventory.*(@interfaceObject|@federation__interfaceObject)/,
		);
		expect(normalized).toMatch(
			/type Inventory.*(@key|@federation__key)\(fields:"id"( resolvable:true)?\)/,
		);
	});
});
