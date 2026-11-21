import { describe, expect, test } from 'bun:test';
import { composeSupergraph } from './compose';
import { fixFor } from './fixes';
import { REFUSED } from './fixtures.test-util';
import { formatCompositionErrors } from './format';

describe('formatCompositionErrors', () => {
	test('one block per error: place, code, message, fix', async () => {
		const sharing = REFUSED.find(
			({ code }) => code === 'INVALID_FIELD_SHARING',
		);
		const result = await composeSupergraph(sharing?.subgraphs ?? []);
		expect(formatCompositionErrors(result.errors ?? [])).toBe(
			[
				'The subgraphs do not compose (1 error).',
				'',
				'products.graphql:7:3 (subgraph "products"): INVALID_FIELD_SHARING',
				'  and reviews.graphql:4:3 (subgraph "reviews")',
				'  Non-shareable field "Product.name" is resolved from multiple subgraphs: it is resolved from subgraphs "products" and "reviews" and defined as non-shareable in all of them',
				'  Fix: Add @shareable to the field in every subgraph that resolves it, or keep it in one subgraph and mark it @external in the others. To move the field, use @override(from: "<subgraph>") in its new subgraph.',
			].join('\n'),
		);
	});

	test('with what each location has, and a message of several lines indented', () => {
		const text = formatCompositionErrors([
			{
				code: 'NO_QUERIES',
				message: 'No queries found in any subgraph.',
				fix: fixFor('NO_QUERIES'),
				locations: [],
			},
			{
				code: 'SATISFIABILITY_ERROR',
				message:
					'The following supergraph API query:\n{\n  me\n}\ncannot be satisfied',
				fix: 'Add a @key.',
				locations: [
					{ subgraph: 'a', line: 2, column: 3 },
					{ subgraph: 'b', file: 'b.graphql' },
					{ subgraph: 'c' },
				],
				subgraph: 'a',
				line: 2,
				column: 3,
			},
		]);
		expect(text).toBe(
			[
				'The subgraphs do not compose (2 errors).',
				'',
				'NO_QUERIES',
				'  No queries found in any subgraph.',
				'  Fix: Declare a query root field in at least one subgraph, such as "type Query { me: User }".',
				'',
				'subgraph "a":2:3: SATISFIABILITY_ERROR',
				'  and b.graphql (subgraph "b")',
				'  and subgraph "c"',
				'  The following supergraph API query:',
				'  {',
				'    me',
				'  }',
				'  cannot be satisfied',
				'  Fix: Add a @key.',
			].join('\n'),
		);
	});
});

describe('fixFor', () => {
	test('a code outside the table gets the general hint', () => {
		expect(fixFor('SOMETHING_NEW')).toBe(
			'Change the subgraph the message names. The code is one of Apollo Federation\'s composition error codes, listed in its "Composition errors" reference.',
		);
	});
});
