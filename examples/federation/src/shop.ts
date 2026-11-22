import { createRouter } from '@softistx/graxia-router';
import { routerMcp } from '@softistx/graxia-router/mcp';
import { DOCUMENTS } from './operations';
import { EXAMPLE_KEY, type SigningKey } from './subgraphs/keys';
import { createProducts } from './subgraphs/products';
import { createReviews } from './subgraphs/reviews';
import { createUsers } from './subgraphs/users';

/**
 * The whole shop in one process: three subgraphs that only answer calls the
 * router signed, the router that composes them, and an MCP server over the
 * supergraph. The spec drives it with no port; `main.ts` serves it.
 */
export async function createShop(options: { key?: SigningKey } = {}) {
	const key = options.key ?? EXAMPLE_KEY;
	const [users, products, reviews] = await Promise.all([
		createUsers({ key }),
		createProducts({ key }),
		createReviews({ key }),
	]);

	// Subgraphs in `subgraphs` are called through their `fetch`, with no socket.
	// `keys` signs every call, the SDL read at start included.
	const router = createRouter({
		subgraphs: { users, products, reviews },
		keys: { current: key },
		health: true,
	});
	await router.ready;

	const mcp = routerMcp(router, {
		name: 'shop',
		operations: { documents: DOCUMENTS },
	});
	await mcp.ready;

	return {
		router,
		mcp,
		subgraphs: { users, products, reviews },
		async dispose() {
			// `router.dispose()` stops `mcp` with it.
			await router.dispose();
			// The router does not own the apps: stop them yourself.
			await Promise.all([
				users.dispose(),
				products.dispose(),
				reviews.dispose(),
			]);
		},
	};
}

export type Shop = Awaited<ReturnType<typeof createShop>>;
