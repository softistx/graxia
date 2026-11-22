import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createTestClient } from '@softistx/graxia/testing';
import { createShop, type Shop } from './shop';

let shop: Shop;
// A shop of its own per test: a mutation must not leak into the next one.
beforeEach(async () => {
	shop = await createShop();
});
afterEach(() => shop.dispose());

describe('a query across the three subgraphs', () => {
	test('products, reviews and users answer one operation', async () => {
		const { data, errors } = await createTestClient(shop.router).query(`{
			product(id: "p1") {
				name
				price
				reviews { body rating author { name } }
			}
		}`);
		expect(errors).toBeUndefined();
		expect(data).toEqual({
			product: {
				name: 'Keyboard',
				price: 90,
				reviews: [{ body: 'Great feel.', rating: 5, author: { name: 'Ada' } }],
			},
		});
	});

	test('a field of reviews on a user of the users subgraph', async () => {
		const { data, errors } = await createTestClient(shop.router).query(
			'{ me { name reviews { product { name } } } }',
		);
		expect(errors).toBeUndefined();
		expect(data).toEqual({
			me: { name: 'Ada', reviews: [{ product: { name: 'Keyboard' } }] },
		});
	});
});

describe('signed calls', () => {
	const unsigned = () =>
		new Request('http://graxia.local/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: '{ _service { sdl } }' }),
		});

	test('every subgraph refuses a call the router did not sign', async () => {
		for (const app of Object.values(shop.subgraphs)) {
			const response = await app.fetch(unsigned());
			expect(response.status).toBeGreaterThanOrEqual(400);
			expect(await response.text()).not.toContain('type Query');
		}
	});

	test('the router, which signs them, is answered', async () => {
		const { data } = await createTestClient(shop.router).query(
			'{ products { name } }',
		);
		expect(data).toEqual({
			products: [
				{ name: 'Keyboard' },
				{ name: 'Monitor' },
				{ name: 'Desk lamp' },
			],
		});
	});
});

describe('a subscription with fields of other subgraphs', () => {
	/** Reads `count` events of a subscription served over SSE, then leaves. */
	async function events(
		query: string,
		count: number,
		during: () => Promise<void>,
	) {
		const controller = new AbortController();
		const response = await shop.router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'text/event-stream',
				},
				body: JSON.stringify({ query }),
				signal: controller.signal,
			}),
		);
		const reader = response.body?.getReader();
		if (!reader) throw new Error('the router sent no body');
		const decoder = new TextDecoder();
		const seen: unknown[] = [];
		let buffer = '';
		let published = false;
		try {
			while (seen.length < count) {
				if (!published) {
					// The subscription is open once the response has started.
					published = true;
					await during();
				}
				const chunk = await reader.read();
				if (chunk.done) break;
				buffer += decoder.decode(chunk.value, { stream: true });
				for (
					let end = buffer.indexOf('\n\n');
					end >= 0;
					end = buffer.indexOf('\n\n')
				) {
					const block = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					const data = block
						.split('\n')
						.find((line) => line.startsWith('data: '));
					if (block.includes('event: next') && data)
						seen.push(JSON.parse(data.slice(6)));
				}
			}
		} finally {
			controller.abort();
		}
		return seen;
	}

	test('each event is completed by the users and products subgraphs', async () => {
		const client = createTestClient(shop.router);
		const seen = await events(
			'subscription { reviewAdded(productId: "p2") { body author { name } product { name price } } }',
			1,
			async () => {
				// Another product first: the subscription filters it out.
				await client.mutate(
					'mutation { addReview(productId: "p1", authorId: "u2", body: "Noisy.", rating: 2) { id } }',
				);
				await client.mutate(
					'mutation { addReview(productId: "p2", authorId: "u2", body: "Sharp.", rating: 5) { id } }',
				);
			},
		);
		expect(seen).toEqual([
			{
				data: {
					reviewAdded: {
						body: 'Sharp.',
						author: { name: 'Grace' },
						product: { name: 'Monitor', price: 240 },
					},
				},
			},
		]);
	});
});

describe('MCP over the supergraph', () => {
	const call = (method: string, params: unknown) =>
		shop.mcp.fetch(
			new Request('http://localhost/mcp', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json, text/event-stream',
				},
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
			}),
		);
	const result = async (response: Response) => {
		const text = await response.text();
		const data = text.split('\n').find((line) => line.startsWith('data:'));
		return JSON.parse(data ? data.slice(5) : text).result;
	};

	test('each persisted operation is a tool', async () => {
		const { tools } = await result(await call('tools/list', {}));
		expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
			'graphql_schema',
			'graphql_query',
			'product_reviews',
			'catalogue',
		]);
	});

	test('a tool runs through the router and crosses the subgraphs', async () => {
		const out = await result(
			await call('tools/call', {
				name: 'product_reviews',
				arguments: { id: 'p1' },
			}),
		);
		expect(out.structuredContent.data.product).toMatchObject({
			name: 'Keyboard',
			price: 90,
			reviews: [{ body: 'Great feel.', author: { name: 'Ada' } }],
		});
	});
});
