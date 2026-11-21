import { type GraphQLSchema, type SchemaChange, Source } from 'graphql';
import {
	type ApiSchemaError,
	apiSchemaFromSupergraph,
	checkSupergraph,
	type SupergraphChange,
	type SupergraphChangeSeverity,
	type SupergraphSubgraph,
} from './index';

/** Reads a value, so that the checks below are expressions. */
const export_ = (_value: unknown): void => {};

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

// --- checkSupergraph and apiSchemaFromSupergraph ---

declare const sdl: string;

const api = apiSchemaFromSupergraph(sdl);
if (api.ok) {
	export_(api.schema satisfies GraphQLSchema);
	export_(api.errors satisfies undefined);
} else {
	export_(api.errors satisfies readonly ApiSchemaError[]);
	export_(api.schema satisfies undefined);
	// @ts-expect-error an error of one SDL names no supergraph
	export_(api.errors[0]?.supergraph);
}
// @ts-expect-error the schema exists once ok is tested
export_(api.schema.getQueryType());

// a Source names the file
const checked = checkSupergraph(new Source(sdl, 'previous.graphql'), sdl);
if (checked.ok) {
	export_(checked.breaking satisfies readonly SupergraphChange[]);
	export_(
		checked.changes[0]?.severity satisfies
			| 'breaking'
			| 'dangerous'
			| 'safe'
			| undefined,
	);
	export_(checked.changes[0]?.type satisfies SchemaChange['type'] | undefined);
	export_(checked.errors satisfies undefined);
} else {
	export_(
		checked.errors[0]?.supergraph satisfies 'previous' | 'next' | undefined,
	);
	export_(checked.breaking satisfies undefined);
}
// @ts-expect-error the changes exist once ok is tested
export_(checked.breaking.length);
// @ts-expect-error a parsed document is not an SDL
checkSupergraph(sdl, { kind: 'Document', definitions: [] });
// @ts-expect-error a severity is one of the three
export const severity: SupergraphChangeSeverity = 'fatal';
