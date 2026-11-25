import { describe, expect, test } from 'bun:test';
import { GraphQLError, parse } from 'graphql';
import { exposable } from './forward';

const NODES = parse('{ me { name } }').definitions;

describe('exposable()', () => {
	test('returns a GraphQLError whose originalError is an Error as is', () => {
		const cause = new Error('connect ECONNREFUSED');
		const error = new GraphQLError('boom', { originalError: cause });

		expect(exposable(error)).toBe(error);
	});

	test('rebuilds a GraphQLError whose originalError is a plain object without it', () => {
		const cause = { code: 'NOT_FOUND', driver: 'raw subgraph object' };
		const error = new GraphQLError('user not found', {
			originalError: cause as unknown as Error,
			nodes: NODES,
			path: ['me', 'name'],
			extensions: { code: 'NOT_FOUND', status: 404 },
		});

		const out = exposable(error);

		expect(out).not.toBe(error);
		expect(out).toBeInstanceOf(GraphQLError);
		expect((out as GraphQLError).originalError).toBeUndefined();
		expect(out.message).toBe('user not found');
		expect((out as GraphQLError).extensions).toEqual({
			code: 'NOT_FOUND',
			status: 404,
		});
		expect((out as GraphQLError).path).toEqual(['me', 'name']);
		expect((out as GraphQLError).nodes).toEqual(error.nodes);
	});

	test('returns a plain Error as is', () => {
		const error = new Error('plain');

		expect(exposable(error)).toBe(error);
	});
});
