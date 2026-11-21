export type { SubgraphSchemaOptions } from './create-subgraph-schema';
export { createSubgraphSchema } from './create-subgraph-schema';
export type { FederationVersion } from './directives';
export {
	FEDERATION_VERSIONS,
	federationDirectives,
	LATEST_FEDERATION_VERSION,
} from './directives';
export {
	type EntityKey,
	type EntityReference,
	type EntityResolvers,
	entity,
} from './entity';
export type { SubgraphTypeDefs } from './source';
export type {
	ReferenceResolver,
	ReferenceResult,
	ReferencesResolver,
	SubgraphResolvers,
	SubgraphTypeResolvers,
} from './types';
