import { describe, expect, test } from 'bun:test';
import { buildSchema, GraphQLSchema } from 'graphql';
import { warnerOf } from '../warn';
import { wrapPlanBuilders } from './plan-builders';

const hooks = [] as never;
const same = (graph: string) => graph;

function withInfo(info: unknown): GraphQLSchema {
	const schema = buildSchema('type Query { a: Int }');
	return new GraphQLSchema({
		...schema.toConfig(),
		extensions: info === undefined ? {} : { stitchingInfo: info },
	});
}

describe('wrapPlanBuilders when stitching changed', () => {
	test.each([
		['no stitchingInfo', undefined],
		['no mergedTypes', {}],
		['mergedTypes that is not an object', { mergedTypes: 'x' }],
	])('warns once for %s', (_name, info) => {
		const warnings: string[] = [];
		wrapPlanBuilders(withInfo(info), hooks, same, (m) => warnings.push(m));
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('stitchingInfo');
		expect(warnings[0]).toContain('onPlan');
	});

	test('says nothing when the shape is the expected one', () => {
		const warnings: string[] = [];
		wrapPlanBuilders(withInfo({ mergedTypes: {} }), hooks, same, (m) =>
			warnings.push(m),
		);
		expect(warnings).toEqual([]);
	});
});

describe('warnerOf', () => {
	test('reports through onUnexpected as an error of the setup phase', () => {
		const seen: { message: string; phase: string }[] = [];
		warnerOf((error, info) =>
			seen.push({ message: (error as Error).message, phase: info.phase }),
		)('careful');
		expect(seen).toEqual([{ message: 'careful', phase: 'setup' }]);
	});

	test('is silent with onUnexpected: false and survives a throwing reporter', () => {
		warnerOf(false)('x');
		expect(() =>
			warnerOf(() => {
				throw new Error('boom');
			})('x'),
		).not.toThrow();
	});
});
