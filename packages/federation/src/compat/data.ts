/**
 * The rows of the `products` reference subgraph, as the implementations of
 * Apollo's subgraph compatibility suite hold them. The suite's assertions name
 * these values, so they are not free to change.
 */

export type UserRow = {
	email: string;
	name: string;
	totalProductsCreated: number;
	yearsOfEmployment: number;
};

export type DeprecatedProductRow = {
	sku: string;
	package: string;
	reason: string;
};

export type ResearchRow = {
	study: { caseNumber: string; description: string };
	outcome: string | null;
};

export type ProductRow = {
	id: string;
	sku: string;
	package: string;
	variation: { id: string };
	dimensions: { size: string; weight: number; unit: string };
	notes: string | null;
	research: readonly ResearchRow[];
};

export type InventoryRow = {
	id: string;
	deprecatedProducts: readonly DeprecatedProductRow[];
};

/** The one user. The `users` subgraph answers 4 for `totalProductsCreated`; this one provides its own count. */
export const user: UserRow = {
	email: 'support@apollographql.com',
	name: 'Jane Smith',
	totalProductsCreated: 1337,
	yearsOfEmployment: 10,
};

export const deprecatedProduct: DeprecatedProductRow = {
	sku: 'apollo-federation-v1',
	package: '@apollo/federation-v1',
	reason: 'Migrate to Federation V2',
};

export const research: readonly ResearchRow[] = [
	{
		study: { caseNumber: '1234', description: 'Federation Study' },
		outcome: null,
	},
	{
		study: { caseNumber: '1235', description: 'Studio Study' },
		outcome: null,
	},
];

const dimensions = { size: 'small', weight: 1, unit: 'kg' };

export const products: readonly ProductRow[] = [
	{
		id: 'apollo-federation',
		sku: 'federation',
		package: '@apollo/federation',
		variation: { id: 'OSS' },
		dimensions,
		notes: null,
		research: research.slice(0, 1),
	},
	{
		id: 'apollo-studio',
		sku: 'studio',
		package: '',
		variation: { id: 'platform' },
		dimensions,
		notes: null,
		research: research.slice(1),
	},
];

export const inventory: InventoryRow = {
	id: 'apollo-oss',
	deprecatedProducts: [deprecatedProduct],
};
