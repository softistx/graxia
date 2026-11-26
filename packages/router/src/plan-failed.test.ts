import { describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import {
	buildSchema,
	GraphQLError,
	type GraphQLObjectType,
	type GraphQLSchema,
} from 'graphql';
import { isPlanFailure, PlanFailedError, planFailed } from './errors';
import { guardResolvers } from './forward';

const SDL = 'type Query { a: A } type A { b: String }';

/** The planner's own error: marked, with no cause. */
function plannerError(message: string): GraphQLError {
	return new GraphQLError(message, {
		extensions: { CRITICAL_ERROR: true },
	});
}

/** What graphql-tools' `relocatedError` makes of an error moved to a deeper path. */
function relocated(
	error: GraphQLError,
	path: (string | number)[],
): GraphQLError {
	return new GraphQLError(error.message, {
		nodes: error.nodes,
		source: error.source,
		positions: error.positions,
		path,
		originalError: error,
		extensions: error.extensions,
	});
}

/** A schema whose `a.b` field returns `failure`, guarded as the stitched schema is. */
function guardedSchema(
	failure: () => unknown,
	exposed: boolean,
): GraphQLSchema {
	const schema = buildSchema(SDL);
	const root = schema.getQueryType()?.getFields()['a'];
	const leaf = (schema.getType('A') as GraphQLObjectType).getFields()['b'];
	if (!root || !leaf) throw new Error('the schema lost a field');
	root.resolve = () => ({});
	leaf.resolve = () => failure();
	guardResolvers(schema, exposed);
	return schema;
}

async function run(failure: () => unknown, maskErrors: boolean) {
	const unexpected: unknown[] = [];
	const graxia = createGraxia({
		schema: guardedSchema(failure, !maskErrors),
		maskErrors,
		onUnexpected: (error) => unexpected.push(error),
	});
	const result = await graxia.execute({ document: '{ a { b } }' });
	return { result, unexpected };
}

const PLANNER = 'Was not able to find any options for id.';

describe.each([
	['thrown by the planner', () => plannerError(PLANNER)],
	[
		'relocated to a child path',
		() => relocated(plannerError(PLANNER), ['a', 'b']),
	],
	[
		'relocated twice',
		() => relocated(relocated(plannerError(PLANNER), ['a']), ['a', 'b']),
	],
])('a planner failure %s', (_name, make) => {
	test('is masked in production and reported as a PlanFailedError', async () => {
		const { result, unexpected } = await run(() => make(), true);
		const [error] = result.errors ?? [];
		expect(result.errors).toHaveLength(1);
		expect(error?.message).toBe('Unexpected error.');
		expect(error?.extensions?.['CRITICAL_ERROR']).toBeUndefined();
		expect(JSON.stringify(result)).not.toContain('Was not able');
		expect(unexpected).toHaveLength(1);
		expect(unexpected[0]).toBeInstanceOf(PlanFailedError);
		expect((unexpected[0] as PlanFailedError).code).toBe(
			'SUBGRAPH_PLAN_FAILED',
		);
	});

	test('is coded SUBGRAPH_PLAN_FAILED with its fix when maskErrors is false', async () => {
		const { result, unexpected } = await run(() => make(), false);
		const [error] = result.errors ?? [];
		expect(error?.message).toBe(PLANNER);
		expect(error?.extensions?.['code']).toBe('SUBGRAPH_PLAN_FAILED');
		expect(error?.extensions?.['fix']).toContain('compose it again');
		expect(error?.extensions?.['CRITICAL_ERROR']).toBeUndefined();
		expect(unexpected).toEqual([]);
	});
});

describe('the other planner failure', () => {
	test('"Failed to create a gateway request." is masked the same way', async () => {
		const { result, unexpected } = await run(
			() => plannerError('Failed to create a gateway request.'),
			true,
		);
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(unexpected[0]).toBeInstanceOf(PlanFailedError);
	});
});

describe('what is not the planner', () => {
	test("a subgraph's own marked error, kept with its raw cause, is not coded SUBGRAPH_PLAN_FAILED", async () => {
		const forwarded = new GraphQLError('subgraph says no', {
			originalError: {
				message: 'subgraph says no',
				extensions: { CRITICAL_ERROR: true },
			} as unknown as Error,
			extensions: { CRITICAL_ERROR: true },
		});
		const { result, unexpected } = await run(() => forwarded, false);
		expect(result.errors?.[0]?.extensions?.['code']).not.toBe(
			'SUBGRAPH_PLAN_FAILED',
		);
		expect(unexpected.some((e) => e instanceof PlanFailedError)).toBe(false);
	});

	test('a relocated copy of a subgraph error is not the planner either', async () => {
		const forwarded = new GraphQLError('subgraph says no', {
			originalError: { message: 'raw' } as unknown as Error,
			extensions: { CRITICAL_ERROR: true },
		});
		const { result, unexpected } = await run(
			() => relocated(forwarded, ['a', 'b']),
			false,
		);
		expect(result.errors?.[0]?.extensions?.['code']).not.toBe(
			'SUBGRAPH_PLAN_FAILED',
		);
		expect(unexpected.some((e) => e instanceof PlanFailedError)).toBe(false);
	});

	test('an unmarked error is left alone', async () => {
		const { result } = await run(() => new GraphQLError('plain'), false);
		expect(result.errors?.[0]?.extensions?.['code']).toBeUndefined();
	});
});

describe('isPlanFailure()', () => {
	test('knows an exposed planner failure, as thrown and as graphql located it', () => {
		const exposed = planFailed(plannerError(PLANNER), true);
		expect(isPlanFailure(exposed)).toBe(true);
		expect(isPlanFailure({ originalError: exposed })).toBe(true);
	});

	test('knows a PlanFailedError, as thrown and as the original of a located error', () => {
		const masked = planFailed(plannerError(PLANNER), false);
		expect(masked).toBeInstanceOf(PlanFailedError);
		expect(isPlanFailure(masked)).toBe(true);
		expect(isPlanFailure({ originalError: masked })).toBe(true);
	});

	test('does not know the planner error itself or any other error', () => {
		expect(isPlanFailure(plannerError(PLANNER))).toBe(false);
		expect(isPlanFailure({ originalError: plannerError(PLANNER) })).toBe(false);
		expect(isPlanFailure({})).toBe(false);
	});
});
