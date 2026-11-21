import type { CodegenConfig } from '@graphql-codegen/cli';

/** Regenerates `generated.ts`: `bun run codegen:fixture`. Never run by build or test. */
const config: CodegenConfig = {
	schema: 'src/codegen-fixture/schema.graphql',
	generates: {
		'src/codegen-fixture/generated.ts': {
			plugins: ['typescript', 'typescript-resolvers'],
			config: {
				// types `__resolveReference` from each @key
				federation: true,
				contextType: './context#FixtureContext',
				useTypeImports: true,
				// the database row, not the GraphQL type, is what resolvers return
				mappers: {
					Product: './models#ProductRow',
					Review: './models#ReviewRow',
					User: './models#UserRef',
				},
			},
		},
	},
};

export default config;
