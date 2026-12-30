import { afterEach, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { GraphQLError, parse } from 'graphql';
import { composeSupergraph } from './compose';
import { type ComposerApi, composerLoader } from './composer';
import { COMPOSABLE, link } from './fixtures.test-util';

const load = composerLoader.load;
afterEach(() => {
	composerLoader.load = load;
});

/** A composer that answers `answer`, or throws it when it is an `Error`. */
const answering = (
	answer: ReturnType<ComposerApi['composeServices']> | Error,
) => {
	composerLoader.load = async () => ({
		composeServices: () => {
			if (answer instanceof Error) throw answer;
			return answer;
		},
	});
};

const errorsOf = async () => {
	const result = await composeSupergraph(COMPOSABLE);
	if (result.ok) throw new Error('expected a refused composition');
	return result.errors;
};

describe('the composer', () => {
	test('the peer has the shape composeSupergraph reads', async () => {
		const api: ComposerApi = await import('@theguild/federation-composition');
		expect(api.composeServices).toBeFunction();
	});

	test('is loaded before a file is read', async () => {
		composerLoader.load = () => Promise.reject(new Error('no composer'));
		await expect(
			composeSupergraph([
				{ name: 'products', url: 'http://products', file: 'missing.graphql' },
			]),
		).rejects.toThrow('no composer');
	});

	test('a wrong list is refused before the composer is loaded', async () => {
		composerLoader.load = () => Promise.reject(new Error('no composer'));
		await expect(composeSupergraph([])).rejects.toBeInstanceOf(
			GraxiaConfigError,
		);
	});

	test('a throw is one COMPOSITION_ERROR, not a rejection', async () => {
		answering(new Error('boom'));
		expect(await errorsOf()).toEqual([
			{
				code: 'COMPOSITION_ERROR',
				message: 'The composer threw instead of composing: boom',
				fix: 'The composer gave no code: it reported an error without one, threw, or answered with nothing. Compose the subgraphs one more at a time to find the one it stops on, and check that the installed composer is in the range this package asks for.',
				locations: [],
			},
		]);
	});

	test.each([
		['nothing', {}],
		['an empty supergraph', { supergraphSdl: '' }],
		['an empty list of errors', { errors: [] }],
	])(
		'%s is a COMPOSITION_ERROR, never an empty supergraph',
		async (_, answer) => {
			answering(answer);
			expect(
				(await errorsOf()).map(({ code, message }) => [code, message]),
			).toEqual([
				[
					'COMPOSITION_ERROR',
					'The composer returned neither a supergraph nor an error.',
				],
			]);
		},
	);
});

describe('errors that repeat', () => {
	const coded = (message: string) =>
		new GraphQLError(message, { extensions: { code: 'X' } });

	test('without a position, only equal messages are one error', async () => {
		answering({
			errors: [coded('No way'), coded('No way'), coded('No way out')],
		});
		expect((await errorsOf()).map(({ message }) => message)).toEqual([
			'No way',
			'No way out',
		]);
	});

	test('without a position, a shorter form of an earlier message is kept', async () => {
		answering({ errors: [coded('No way out'), coded('No way')] });
		expect(await errorsOf()).toHaveLength(2);
	});
});

describe('a document that went through JSON', () => {
	const jsonOf = (sdl: string) => JSON.parse(JSON.stringify(parse(sdl)));

	test('composes', async () => {
		const result = await composeSupergraph([
			{
				name: 'products',
				url: 'http://products',
				typeDefs: jsonOf(`${link('"@key"')} type Query { ok: Boolean }`),
			},
		]);
		expect(result.ok).toBe(true);
	});

	test('refused, its errors name the subgraph and have no position', async () => {
		const result = await composeSupergraph([
			{
				name: 'products',
				url: 'http://products',
				typeDefs: jsonOf(
					`${link('"@key"')} type Query { product: Product } type Product @key(fields: "sku") { id: ID! }`,
				),
			},
		]);
		if (result.ok) throw new Error('expected a refused composition');
		expect(
			result.errors.map(({ code, subgraph, coordinate, line }) => [
				code,
				subgraph,
				coordinate,
				line,
			]),
		).toEqual([['KEY_INVALID_FIELDS', 'products', undefined, undefined]]);
	});

	test('a link graxia refuses is still the composer to report', async () => {
		// Past every composer in the peer range, which knows more than graxia does.
		const result = await composeSupergraph([
			{
				name: 'products',
				url: 'http://products',
				typeDefs: jsonOf(
					`${link('"@key"', 'v2.99')} type Query { ok: Boolean }`,
				),
			},
		]);
		if (result.ok) throw new Error('expected a refused composition');
		expect(result.errors[0]?.code).toBe('UNKNOWN_FEDERATION_LINK_VERSION');
	});
});
