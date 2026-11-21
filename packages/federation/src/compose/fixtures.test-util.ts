import { Source } from 'graphql';
import type { SupergraphSubgraph } from './types';

export const link = (imports: string, version = 'v2.9') =>
	`extend schema @link(url: "https://specs.apollo.dev/federation/${version}", import: [${imports}])`;

/** A subgraph whose SDL is in `<name>.graphql`; the `@link` is line 1, the body starts on line 2. */
export const subgraph = (
	name: string,
	imports: string,
	body: string,
): SupergraphSubgraph => ({
	name,
	url: `http://${name}.internal/graphql`,
	typeDefs: new Source(`${link(imports)}\n${body}`, `${name}.graphql`),
});

/** Two subgraphs that compose: `products` owns Product, `reviews` adds a field to it. */
export const COMPOSABLE: readonly SupergraphSubgraph[] = [
	subgraph(
		'products',
		'"@key"',
		`type Query {
  product(id: ID!): Product
}
type Product @key(fields: "id") {
  id: ID!
  name: String
}`,
	),
	subgraph(
		'reviews',
		'"@key"',
		`type Product @key(fields: "id") {
  id: ID!
  reviews: [String!]!
}`,
	),
];

/** One refused composition per frequent code, with what its first error must say. */
export const REFUSED: readonly {
	readonly code: string;
	readonly subgraphs: readonly SupergraphSubgraph[];
	readonly coordinate: string;
	/** `file:line:column` of each location, in order. */
	readonly at: readonly string[];
}[] = [
	{
		code: 'INVALID_FIELD_SHARING',
		subgraphs: [
			subgraph(
				'products',
				'"@key"',
				`type Query {
  product: Product
}
type Product @key(fields: "id") {
  id: ID!
  name: String
}`,
			),
			subgraph(
				'reviews',
				'"@key"',
				`type Product @key(fields: "id") {
  id: ID!
  name: String
}`,
			),
		],
		coordinate: 'Product.name',
		at: ['products.graphql:7:3', 'reviews.graphql:4:3'],
	},
	{
		code: 'SATISFIABILITY_ERROR',
		subgraphs: [
			subgraph(
				'accounts',
				'"@key"',
				`type Query {
  users: [User]
}
type User @key(fields: "id") {
  id: ID!
}`,
			),
			subgraph(
				'profiles',
				'"@key", "@shareable"',
				`type Query {
  me: User @shareable
}
type User {
  id: ID! @shareable
  name: String
}`,
			),
		],
		coordinate: 'User.name',
		at: ['accounts.graphql:5:6', 'profiles.graphql:7:3'],
	},
	{
		code: 'KEY_INVALID_FIELDS',
		subgraphs: [
			subgraph(
				'products',
				'"@key"',
				`type Query {
  ok: Boolean
}
type Product @key(fields: "sku") {
  id: ID!
}`,
			),
		],
		coordinate: 'Product',
		at: ['products.graphql:5:14'],
	},
	{
		code: 'EXTERNAL_UNUSED',
		subgraphs: [
			subgraph(
				'products',
				'"@key", "@external"',
				`type Query {
  ok: Boolean
}
type Product @key(fields: "id") {
  id: ID!
  weight: Int @external
}`,
			),
		],
		coordinate: 'Product.weight',
		at: ['products.graphql:7:3'],
	},
	{
		code: 'EXTERNAL_MISSING_ON_BASE',
		subgraphs: [
			subgraph(
				'shipping',
				'"@key", "@external", "@requires"',
				`type Query {
  ok: Boolean
}
type Product @key(fields: "id") {
  id: ID!
  weight: Int @external
  cost: Int @requires(fields: "weight")
}`,
			),
			subgraph(
				'products',
				'"@key"',
				`type Product @key(fields: "id") {
  id: ID!
}`,
			),
		],
		coordinate: 'Product.weight',
		at: ['shipping.graphql:7:3'],
	},
	{
		code: 'FIELD_TYPE_MISMATCH',
		subgraphs: [
			subgraph(
				'products',
				'"@key", "@shareable"',
				`type Query {
  ok: Boolean
}
type Product @key(fields: "id") {
  id: ID!
  price: String @shareable
}`,
			),
			subgraph(
				'pricing',
				'"@key", "@shareable"',
				`type Product @key(fields: "id") {
  id: ID!
  price: Int @shareable
}`,
			),
		],
		coordinate: 'Product.price',
		at: ['pricing.graphql:4:3', 'products.graphql:7:3'],
	},
];
