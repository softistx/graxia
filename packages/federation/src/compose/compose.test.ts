import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStitchedSchemaFromSupergraphSdl } from '@graphql-tools/federation';
import { GraxiaConfigError } from '@softistx/graxia';
import { graphqlSync } from 'graphql';
import { createSubgraphSchema } from '../create-subgraph-schema';
import { FEDERATION_VERSIONS } from '../directives';
import { composeSupergraph } from './compose';
import { COMPOSER_PACKAGE, composerLoader } from './composer';
import { FIXED_CODES } from './fixes';
import { COMPOSABLE, link, REFUSED, subgraph } from './fixtures.test-util';
import type { SupergraphFailure, SupergraphSubgraph } from './types';

const failure = async (
	subgraphs: readonly SupergraphSubgraph[],
): Promise<SupergraphFailure> => {
	const result = await composeSupergraph(subgraphs);
	if (result.ok) throw new Error('expected a refused composition');
	return result;
};

const refusal = async (subgraphs: unknown): Promise<string> => {
	try {
		await composeSupergraph(subgraphs as readonly SupergraphSubgraph[]);
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('expected a GraxiaConfigError');
};

describe('a supergraph', () => {
	test('names each subgraph with its url, and has an id', async () => {
		const result = await composeSupergraph(COMPOSABLE);
		if (!result.ok) throw new Error('expected a supergraph');
		expect(result.supergraphSdl).toContain(
			'PRODUCTS @join__graph(name: "products", url: "http://products.internal/graphql")',
		);
		expect(result.supergraphSdl).toContain(
			'REVIEWS @join__graph(name: "reviews", url: "http://reviews.internal/graphql")',
		);
		expect(result.id).toMatch(/^[0-9a-f]{64}$/);
		expect(result.errors).toBeUndefined();
	});

	test('the id follows the SDL: the same subgraphs give the same id, a change another', async () => {
		const [first, again, changed] = await Promise.all([
			composeSupergraph(COMPOSABLE),
			composeSupergraph(COMPOSABLE),
			composeSupergraph([
				...COMPOSABLE,
				subgraph('extra', '"@key"', 'type Query { extra: Boolean }'),
			]),
		]);
		expect(first.id).toBe(again.id as string);
		expect(changed.id).not.toBe(first.id);
	});

	test('builds the stitched schema a router serves', async () => {
		const result = await composeSupergraph(COMPOSABLE);
		if (!result.ok) throw new Error('expected a supergraph');
		const schema = getStitchedSchemaFromSupergraphSdl({
			supergraphSdl: result.supergraphSdl,
		});
		const product = schema.getType('Product');
		expect(product && 'getFields' in product).toBe(true);
		const answer = graphqlSync({
			schema,
			source: '{ __type(name: "Product") { fields { name } } }',
		});
		expect(answer.data).toEqual({
			__type: {
				fields: [{ name: 'id' }, { name: 'name' }, { name: 'reviews' }],
			},
		});
	});

	test.each(FEDERATION_VERSIONS)('composes a %s subgraph', async (version) => {
		const result = await composeSupergraph([
			{
				name: 'products',
				url: 'http://products.internal/graphql',
				typeDefs: `${link('"@key"', version)}\ntype Query { ok: Boolean }`,
			},
		]);
		expect(result.ok).toBe(true);
	});

	test('a version past the newest the composer knows is refused with the range', async () => {
		const { errors } = await failure([
			{
				name: 'products',
				url: 'http://products.internal/graphql',
				typeDefs: `${link('"@key"', 'v2.10')}\ntype Query { ok: Boolean }`,
			},
		]);
		expect(errors[0]).toMatchObject({
			code: 'UNKNOWN_FEDERATION_LINK_VERSION',
			subgraph: 'products',
			fix: 'Use a federation version the composer knows in the @link url: v2.0 to v2.9.',
		});
	});
});

describe('SDL from a file', () => {
	let directory: string | undefined;
	afterEach(async () => {
		if (directory) await rm(directory, { recursive: true });
		directory = undefined;
	});

	test('is read, and an error names the path given', async () => {
		directory = await mkdtemp(join(tmpdir(), 'graxia-compose-'));
		const file = join(directory, 'products.graphql');
		await Bun.write(
			file,
			`${link('"@key"')}\ntype Query { ok: Boolean }\ntype Product @key(fields: "sku") {\n  id: ID!\n}\n`,
		);
		const { errors } = await failure([
			{ name: 'products', url: 'http://products.internal/graphql', file },
		]);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({
			code: 'KEY_INVALID_FIELDS',
			subgraph: 'products',
			file,
			line: 3,
			column: 14,
		});
	});

	test('a file that does not exist is refused with the working directory', async () => {
		expect(
			await refusal([
				{ name: 'products', url: 'http://p', file: 'nowhere/products.graphql' },
			]),
		).toBe(
			`composeSupergraph: the file "nowhere/products.graphql" of the subgraph "products" does not exist. The path is relative to the working directory (${process.cwd()}).`,
		);
	});
});

describe('a refused composition', () => {
	test.each(REFUSED)(
		'$code names the subgraphs, the coordinate, the position and the fix',
		async (fixture) => {
			const { errors } = await failure(fixture.subgraphs);
			const [error] = errors;
			expect(error?.code).toBe(fixture.code);
			expect(error?.coordinate).toBe(fixture.coordinate);
			expect(
				error?.locations.map(
					({ file, line, column }) => `${file}:${line}:${column}`,
				),
			).toEqual([...fixture.at]);
			expect(
				error?.locations.map(({ subgraph: name }) => `${name}.graphql`),
			).toEqual(fixture.at.map((at) => at.split(':')[0] as string));
			expect(`${error?.file}:${error?.line}:${error?.column}`).toBe(
				fixture.at[0] as string,
			);
			expect(FIXED_CODES).toContain(fixture.code);
			expect(error?.fix.length).toBeGreaterThan(20);
		},
	);

	test('the message loses the [subgraph] prefix the composer puts', async () => {
		const { errors } = await failure(
			REFUSED.find(({ code }) => code === 'EXTERNAL_UNUSED')?.subgraphs ?? [],
		);
		expect(errors[0]?.message).toStartWith(
			'Field "Product.weight" is marked @external but is not used',
		);
	});

	test('a syntax error is an INVALID_GRAPHQL error per subgraph, not a throw', async () => {
		const { errors } = await failure([
			subgraph('products', '"@key"', 'type Query {\n  ok: \n}'),
			{ name: 'reviews', url: 'http://reviews', typeDefs: 'type Query {' },
			...COMPOSABLE.slice(1).map((entry) => ({ ...entry, name: 'fine' })),
		]);
		expect(errors).toEqual([
			{
				code: 'INVALID_GRAPHQL',
				message: 'Syntax Error: Expected Name, found "}".',
				fix: 'Correct the syntax at this position: the SDL of a subgraph must parse on its own.',
				locations: [
					{
						subgraph: 'products',
						file: 'products.graphql',
						line: 4,
						column: 1,
					},
				],
				subgraph: 'products',
				file: 'products.graphql',
				line: 4,
				column: 1,
			},
			{
				code: 'INVALID_GRAPHQL',
				message: 'Syntax Error: Expected Name, found <EOF>.',
				fix: 'Correct the syntax at this position: the SDL of a subgraph must parse on its own.',
				locations: [{ subgraph: 'reviews', line: 1, column: 13 }],
				subgraph: 'reviews',
				line: 1,
				column: 13,
			},
		]);
	});

	test('SDL given as a string has a line and no file', async () => {
		const { errors } = await failure([
			{
				name: 'products',
				url: 'http://products',
				typeDefs: `${link('"@key"')}\ntype Query { ok: Missing }`,
			},
		]);
		expect(errors[0]).toMatchObject({
			code: 'INVALID_GRAPHQL',
			subgraph: 'products',
			line: 2,
			column: 18,
		});
		expect(errors[0]?.file).toBeUndefined();
	});

	test('an unknown directive is reported once', async () => {
		const { errors } = await failure([
			subgraph(
				'products',
				'"@key"',
				'type Query {\n  ok: Boolean @tag(name: "x")\n}',
			),
		]);
		expect(
			errors.map(({ code, line, column }) => [code, line, column]),
		).toEqual([['INVALID_GRAPHQL', 3, 15]]);
		expect(errors[0]?.message).toStartWith('Unknown directive "@tag".');
	});
});

describe("graxia's own @cost and @listSize", () => {
	const body =
		'type Query {\n  dear: Int @cost(weight: 7)\n  many: [Int] @listSize(assumedSize: 3)\n}';

	test('compose without an import, and stay out of the supergraph', async () => {
		const result = await composeSupergraph([
			subgraph('products', '"@key"', body),
		]);
		if (!result.ok) throw new Error('expected a supergraph');
		expect(result.supergraphSdl).not.toContain('@cost');
		expect(result.supergraphSdl).not.toContain('@listSize');
	});

	test('the _service.sdl of such a subgraph composes too', async () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${link('"@key"')}\n${body}`,
			incremental: false,
		});
		const answer = graphqlSync({ schema, source: '{ _service { sdl } }' });
		const { sdl } = (answer.data as { _service: { sdl: string } })._service;
		const result = await composeSupergraph([
			{ name: 'products', url: 'http://products', typeDefs: sdl },
		]);
		expect(result.ok).toBe(true);
	});

	test('imported, they are the federation ones and reach the supergraph', async () => {
		const result = await composeSupergraph([
			subgraph('products', '"@key", "@cost", "@listSize"', body),
		]);
		if (!result.ok) throw new Error('expected a supergraph');
		expect(result.supergraphSdl).toContain('@cost(weight: 7)');
	});
});

describe('a wrong list is refused before composing', () => {
	const typeDefs = 'type Query { ok: Boolean }';

	test('no subgraph', async () => {
		expect(await refusal([])).toStartWith(
			'composeSupergraph takes at least one subgraph: composeSupergraph([{ name:',
		);
	});

	test('a missing name', async () => {
		expect(await refusal([{ url: 'http://a', typeDefs }])).toBe(
			'composeSupergraph: subgraphs[0] needs a "name", such as "products".',
		);
	});

	test('a repeated name', async () => {
		const one = { name: 'products', url: 'http://a', typeDefs };
		expect(await refusal([one, one])).toBe(
			'composeSupergraph: two subgraphs are named "products". Give each subgraph its own name.',
		);
	});

	test('a missing url', async () => {
		expect(await refusal([{ name: 'products', typeDefs }])).toBe(
			'composeSupergraph: the subgraph "products" needs a "url", such as "http://products.internal/graphql".',
		);
	});

	test('neither typeDefs nor file, or both', async () => {
		const base = { name: 'products', url: 'http://a' };
		expect(await refusal([base])).toBe(
			'composeSupergraph: the subgraph "products" takes either "typeDefs" (its SDL) or "file" (the path of its SDL), not neither.',
		);
		expect(await refusal([{ ...base, typeDefs, file: 'a.graphql' }])).toBe(
			'composeSupergraph: the subgraph "products" takes either "typeDefs" (its SDL) or "file" (the path of its SDL), not both.',
		);
	});
});

describe('the optional peer', () => {
	const load = composerLoader.load;
	afterEach(() => {
		composerLoader.load = load;
	});

	test('missing: the error gives the install command', async () => {
		// what Bun 1.4.4 rejects an import() of a package that is not installed
		// with: a ResolveMessage with this code and this message
		composerLoader.load = () =>
			Promise.reject(
				Object.assign(
					new Error(
						`Cannot find package '${COMPOSER_PACKAGE}' imported from x`,
					),
					{ code: 'ERR_MODULE_NOT_FOUND' },
				),
			);
		expect(await refusal(COMPOSABLE)).toBe(
			'composeSupergraph needs the optional peer "@theguild/federation-composition", which is not installed. Run: bun add @theguild/federation-composition',
		);
	});

	test('another failure of the import is not hidden', async () => {
		const broken = new Error('boom');
		composerLoader.load = () => Promise.reject(broken);
		await expect(composeSupergraph(COMPOSABLE)).rejects.toBe(broken);
	});
});
