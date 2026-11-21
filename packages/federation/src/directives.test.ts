import { describe, expect, test } from 'bun:test';
import { costDirectives } from '@softistx/graxia';
import {
	GraphQLObjectType,
	GraphQLSchema,
	GraphQLString,
	specifiedDirectives,
} from 'graphql';
import {
	elementNames,
	FEDERATION_VERSIONS,
	federationDirectives,
	LATEST_FEDERATION_VERSION,
} from './directives';

const names = (version?: (typeof FEDERATION_VERSIONS)[number]) =>
	federationDirectives(version).map((directive) => directive.name);

describe('federationDirectives', () => {
	test('the newest version by default, without the directives core owns', () => {
		expect(LATEST_FEDERATION_VERSION).toBe(
			FEDERATION_VERSIONS.at(-1) as 'v2.9',
		);
		expect(names()).toEqual(names('v2.9'));
		expect(names()).toEqual([
			'link',
			'key',
			'requires',
			'provides',
			'external',
			'shareable',
			'extends',
			'override',
			'inaccessible',
			'tag',
			'composeDirective',
			'interfaceObject',
			'authenticated',
			'requiresScopes',
			'policy',
			'context',
			'fromContext',
		]);
	});

	test('each version adds what it introduced', () => {
		const added = FEDERATION_VERSIONS.map((version, index) => {
			const before =
				index === 0
					? []
					: elementNames(FEDERATION_VERSIONS[index - 1] as 'v2.0');
			return [
				version,
				elementNames(version).filter((name) => !before.includes(name)),
			];
		});
		expect(added).toEqual([
			[
				'v2.0',
				[
					'@key',
					'@requires',
					'@provides',
					'@external',
					'@shareable',
					'@extends',
					'@override',
					'@inaccessible',
					'@tag',
					'FieldSet',
				],
			],
			['v2.1', ['@composeDirective']],
			['v2.2', []],
			['v2.3', ['@interfaceObject']],
			['v2.4', []],
			['v2.5', ['@authenticated', '@requiresScopes', 'Scope']],
			['v2.6', ['@policy', 'Policy']],
			['v2.7', []],
			['v2.8', ['@context', '@fromContext', 'ContextFieldValue']],
			['v2.9', ['@cost', '@listSize']],
		]);
	});

	test('the shapes that changed between versions', () => {
		const of = (
			version: (typeof FEDERATION_VERSIONS)[number],
			name: string,
		) => {
			const directive = federationDirectives(version).find(
				(d) => d.name === name,
			);
			if (!directive) throw new Error(`no @${name} in ${version}`);
			return directive;
		};
		expect(of('v2.1', 'shareable').isRepeatable).toBe(false);
		expect(of('v2.2', 'shareable').isRepeatable).toBe(true);
		expect(of('v2.3', 'tag').locations).not.toContain('SCHEMA');
		expect(of('v2.4', 'tag').locations).toContain('SCHEMA');
		expect(of('v2.6', 'override').args.map((arg) => arg.name)).toEqual([
			'from',
		]);
		expect(of('v2.7', 'override').args.map((arg) => arg.name)).toEqual([
			'from',
			'label',
		]);
		expect(
			of('v2.9', 'key').args.map((arg) => `${arg.name}: ${arg.type}`),
		).toEqual(['fields: FieldSet!', 'resolvable: Boolean']);
	});

	test("they sit beside core's costDirectives in a hand-built schema", () => {
		const schema = new GraphQLSchema({
			query: new GraphQLObjectType({
				name: 'Query',
				fields: { ok: { type: GraphQLString } },
			}),
			directives: [
				...specifiedDirectives,
				...costDirectives,
				...federationDirectives(),
			],
		});
		expect(schema.getDirective('key')).toBeDefined();
		expect(schema.getType('FieldSet')).toBeDefined();
	});
});
