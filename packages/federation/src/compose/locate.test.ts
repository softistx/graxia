import { describe, expect, test } from 'bun:test';
import { GraphQLError, parse, Source } from 'graphql';
import { locate } from './locate';
import type { LoadedSubgraph } from './subgraphs';

const loaded = (name: string, sdl: string, source = true): LoadedSubgraph => ({
	name,
	url: `http://${name}`,
	document: parse(source ? new Source(sdl, `${name}.graphql`) : sdl),
	...(source ? { file: `${name}.graphql` } : {}),
});

const a = loaded(
	'a',
	'type Query {\n  product(id: ID!): Product\n}\ntype Product {\n  id: ID!\n}\nenum Size {\n  S\n}',
);
const b = loaded('b', 'extend type Product {\n  name: String\n}');
const c = loaded('c', 'type Other {\n  id: ID\n}', false);

const at = (message: string, subgraphs = [a, b, c]) => {
	const { coordinate, locations } = locate(
		new GraphQLError(message),
		subgraphs,
	);
	return [
		coordinate,
		...locations.map(({ subgraph, file, line, column }) =>
			[subgraph, file, line, column].join(' '),
		),
	];
};

describe('locate', () => {
	test('reads the subgraphs of a list: "a" and "b"; "a", "b" and "c"', () => {
		expect(at('Field "Product.id" differs in subgraphs "a" and "b"')).toEqual([
			'Product.id',
			'a a.graphql 5 3',
			'b b.graphql 1 13',
		]);
		expect(at('Type "Product" differs in subgraphs "a", "b" and "c"')).toEqual([
			'Product',
			'a a.graphql 4 6',
			'b b.graphql 1 13',
			'c   ',
		]);
	});

	test('a subgraph that lacks the field points at the type', () => {
		expect(
			at('from subgraph "a": cannot find field "Product.name" of subgraph "b"'),
		).toEqual(['Product.name', 'a a.graphql 4 6', 'b b.graphql 2 3']);
	});

	test('an argument and an enum value are coordinates', () => {
		expect(at('Argument "Query.product(id:)" in subgraph "a"')).toEqual([
			'Query.product(id:)',
			'a a.graphql 2 11',
		]);
		expect(at('Value "Size.S" in subgraph "a"')).toEqual([
			'Size.S',
			'a a.graphql 8 3',
		]);
	});

	test('with no subgraph named, every subgraph defining the coordinate is a location', () => {
		expect(at('Type "Product" is wrong')).toEqual([
			'Product',
			'a a.graphql 4 6',
			'b b.graphql 1 13',
		]);
	});

	test('a subgraph name is never taken for a coordinate', () => {
		const product = loaded('Product', 'type Query {\n  ok: Boolean\n}');
		expect(at('Something in subgraph "Product"', [a, product])).toEqual([
			undefined,
			'Product Product.graphql  ',
		]);
	});

	test('nothing found: no location, the message as it is', () => {
		expect(locate(new GraphQLError('No queries found'), [a, b])).toEqual({
			message: 'No queries found',
			locations: [],
		});
	});

	test("the composer's own position wins, and counts the source's offset", () => {
		const source = new Source('type Product {\n  id: ID\n}', 'schema.ts', {
			line: 10,
			column: 5,
		});
		const document = parse(source);
		const embedded: LoadedSubgraph = {
			name: 'embedded',
			url: 'http://embedded',
			document,
			file: 'schema.ts',
		};
		const error = new GraphQLError('[embedded] On type "Product": wrong key', {
			nodes: [document.definitions[0] as never],
			extensions: { subgraphName: 'embedded' },
		});
		expect(locate(error, [a, embedded])).toEqual({
			message: 'On type "Product": wrong key',
			coordinate: 'Product',
			locations: [
				{ subgraph: 'embedded', file: 'schema.ts', line: 10, column: 5 },
			],
		});
	});

	test("the composer's position is used only when it is in the subgraph's SDL", () => {
		const own = a.document.definitions[1];
		const foreign = parse(new Source('type Product {\n\n  id: ID\n}', 'x'))
			.definitions[0];
		const placed = (node: typeof own) =>
			locate(
				new GraphQLError('[a] "Product.id" is wrong', {
					...(node ? { nodes: [node] } : {}),
					extensions: { subgraphName: 'a' },
				}),
				[a, b],
			).locations;
		expect(placed(own)).toEqual([
			{ subgraph: 'a', file: 'a.graphql', line: 4, column: 1 },
		]);
		// falls through to the coordinate
		expect(placed(foreign)).toEqual([
			{ subgraph: 'a', file: 'a.graphql', line: 5, column: 3 },
		]);
	});

	test('a location without its source is no location', () => {
		const bare = JSON.parse(JSON.stringify(a.document));
		const subgraph = { name: 'a', url: 'http://a', document: bare };
		// graphql refuses to build a GraphQLError over such a node
		const error = {
			message: '[a] "Product.id" is wrong',
			nodes: [bare.definitions[1]],
			extensions: { subgraphName: 'a' },
		} as unknown as GraphQLError;
		const { locations } = locate(error, [subgraph]);
		expect(locations).toEqual([{ subgraph: 'a' }]);
	});

	test('the type stands in for the coordinate only in a subgraph the error names', () => {
		// "Product.name" is in b alone
		expect(at('Field "Product.name" is wrong')).toEqual([
			'Product.name',
			'b b.graphql 2 3',
		]);
		expect(
			at('Field "Product.name" is wrong in subgraphs "a" and "b"'),
		).toEqual(['Product.name', 'a a.graphql 4 6', 'b b.graphql 2 3']);
	});
});
