import { afterAll, describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { createRouter } from '../create-router';
import { forbidSockets } from '../in-process.test-util';
import { defineRouterPlugin } from './define';

const LINK = (imports: string) =>
	`extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: [${imports}])`;

const CATALOG = `${LINK('"@key"')}
type Query { product: Product }
type Product @key(fields: "id") { id: ID! weight: Int }`;

const SHIPPING = `${LINK('"@key", "@external", "@requires"')}
type Product @key(fields: "id") {
	id: ID!
	weight: Int @external
	shipping: Int @requires(fields: "weight")
}`;

const LABELS = `${LINK('"@key", "@external", "@requires"')}
type Product @key(fields: "id") {
	id: ID!
	shipping: Int @external
	label: String @requires(fields: "shipping")
}`;

type Ref = { id: string; weight?: number; shipping?: number };

const allowSockets = forbidSockets();
afterAll(allowSockets);

/** A subgraph as an app of this process, counting the requests it receives. */
function app(schema: ReturnType<ReturnType<typeof createSubgraphSchema>>) {
	const graxia = createGraxia({ schema, onUnexpected: false });
	const calls: string[] = [];
	return {
		calls,
		fetch(request: Request) {
			return request
				.clone()
				.json()
				.then((body: { query: string }) => {
					calls.push(body.query);
					return graxia.fetch(request);
				});
		},
		dispose: () => graxia.dispose({ timeout: 100 }),
	};
}

function fixture() {
	const resolve = (refs: readonly Ref[]) => refs.map((ref) => ({ ...ref }));
	const catalog = app(
		createSubgraphSchema()({
			typeDefs: CATALOG,
			resolvers: {
				Query: { product: () => ({ id: 'p1' }) },
				Product: { __resolveReferences: resolve, weight: () => 7 },
			},
		}),
	);
	const shipping = app(
		createSubgraphSchema()({
			typeDefs: SHIPPING,
			resolvers: {
				Product: {
					__resolveReferences: resolve,
					shipping: (product: Ref) => (product.weight ?? 0) * 3,
				},
			},
		}),
	);
	const labels = app(
		createSubgraphSchema()({
			typeDefs: LABELS,
			resolvers: {
				Product: {
					__resolveReferences: resolve,
					label: (product: Ref) => `ships at ${product.shipping}`,
				},
			},
		}),
	);
	return { catalog, shipping, labels };
}

async function start(
	fx: ReturnType<typeof fixture>,
	failOn: (typeName: string, subgraph: string) => boolean,
) {
	const failure = new Error('no plan for this step');
	const planned: string[] = [];
	const plugin = defineRouterPlugin({
		name: 'refuse-step',
		onPlan: ({ kind, typeName, subgraph }) => {
			if (kind !== 'entity') return;
			planned.push(`${typeName} from ${subgraph}`);
			if (failOn(typeName, subgraph)) throw failure;
		},
	});
	const router = await createRouter({
		subgraphs: fx,
		onUnexpected: false,
		maskErrors: false,
		plugins: [plugin],
	} as never);
	await router.ready;
	for (const subgraph of Object.values(fx)) subgraph.calls.length = 0;
	return { router, failure, planned };
}

describe('onPlan refusing an entity step whose fields need a @requires chain (ordinary step)', () => {
	test('a refused @requires step never reaches its subgraph', async () => {
		const fx = fixture();
		const { router, failure, planned } = await start(
			fx,
			(_, subgraph) => subgraph === 'catalog',
		);
		await using _router = router;
		const { data, errors } = await router.execute({
			document: '{ product { id shipping label } }',
		});
		expect(planned.length).toBeGreaterThan(0);
		expect(errors?.length).toBeGreaterThan(0);
		for (const error of errors ?? [])
			expect(error.message).toBe(failure.message);
		expect(data?.['product']).toMatchObject({ id: 'p1', shipping: null });
		expect(fx.shipping.calls).toEqual([]);
		expect(fx.labels.calls).toEqual([]);
	});

	test('a refused step fetches no field of the chain, the unselected link included', async () => {
		const fx = fixture();
		const { router, failure } = await start(
			fx,
			(_, subgraph) => subgraph === 'catalog',
		);
		await using _router = router;
		const { data, errors } = await router.execute({
			document: '{ product { id label } }',
		});
		expect(errors?.map((error) => [error.message, error.path])).toEqual([
			[failure.message, ['product', 'label']],
		]);
		expect(data?.['product']).toMatchObject({ id: 'p1', label: null });
		expect(fx.shipping.calls).toEqual([]);
		expect(fx.labels.calls).toEqual([]);
	});

	test('an allowed chain is fetched, so the refusal above is the hook, not the fixture', async () => {
		const fx = fixture();
		const { router } = await start(fx, () => false);
		await using _router = router;
		const { data, errors } = await router.execute({
			document: '{ product { id shipping label } }',
		});
		expect(errors).toBeUndefined();
		expect(data?.['product']).toEqual({
			id: 'p1',
			shipping: 21,
			label: 'ships at 21',
		});
		expect(fx.shipping.calls.length).toBeGreaterThan(0);
		expect(fx.labels.calls.length).toBeGreaterThan(0);
	});
});
