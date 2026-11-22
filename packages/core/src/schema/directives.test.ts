import { describe, expect, test } from 'bun:test';
import {
	buildSchema,
	GraphQLDeferDirective,
	GraphQLSchema,
	GraphQLStreamDirective,
} from 'graphql';
import { withIncrementalDirectives } from './directives';

describe('withIncrementalDirectives', () => {
	const built = buildSchema('type Query { a: String }');

	test('adds @defer and @stream to a schema built outside createSchema', () => {
		const schema = withIncrementalDirectives(built);
		expect(schema).not.toBe(built);
		expect(schema.getDirective('defer')).toBe(GraphQLDeferDirective);
		expect(schema.getDirective('stream')).toBe(GraphQLStreamDirective);
		expect(schema.getQueryType()?.name).toBe('Query');
	});

	test('keeps the extensions of the schema', () => {
		const config = built.toConfig();
		const schema = withIncrementalDirectives(
			new GraphQLSchema({ ...config, extensions: { marker: 1 } }),
		);
		expect(schema.extensions).toEqual({ marker: 1 });
	});

	test('returns a schema that already declares them as it is', () => {
		const once = withIncrementalDirectives(built);
		expect(withIncrementalDirectives(once)).toBe(once);
	});
});
