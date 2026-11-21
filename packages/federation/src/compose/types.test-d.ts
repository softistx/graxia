import type { SupergraphSubgraph } from './index';

const name = 'products';
const url = 'http://products.internal/graphql';
const typeDefs = 'type Query { ok: Boolean }';

// the SDL or the file that holds it
export const inline: SupergraphSubgraph = { name, url, typeDefs };
export const fromFile: SupergraphSubgraph = {
	name,
	url,
	file: 'products.graphql',
};

// @ts-expect-error both typeDefs and file
export const both: SupergraphSubgraph = {
	name,
	url,
	typeDefs,
	file: 'products.graphql',
};

// @ts-expect-error neither typeDefs nor file
export const neither: SupergraphSubgraph = { name, url };

// @ts-expect-error a subgraph has a url
export const noUrl: SupergraphSubgraph = { name, typeDefs };
