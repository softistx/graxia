/**
 * Runs one subgraph as its own process: `bun src/serve-subgraph.ts users`.
 * `graxia-router dev` starts the three of them (see `graxia-router.config.ts`)
 * and sets `PORT` for each.
 */
import { keyFromEnv } from './subgraphs/keys';
import { createProducts } from './subgraphs/products';
import { createReviews } from './subgraphs/reviews';
import { createUsers } from './subgraphs/users';

const factories = {
	users: createUsers,
	products: createProducts,
	reviews: createReviews,
};

const name = process.argv[2];
if (name !== 'users' && name !== 'products' && name !== 'reviews') {
	console.error('usage: bun src/serve-subgraph.ts users|products|reviews');
	process.exit(2);
}

const app = await factories[name]({ key: keyFromEnv() });
const server = Bun.serve({
	port: Number(process.env['PORT'] ?? 4001),
	hostname: '127.0.0.1',
	fetch: (request) => app.fetch(request),
	// A reviews subscription arrives as server-sent events and idles between events.
	idleTimeout: 0,
});
console.log(`${name} listening on ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
	process.on(signal, async () => {
		await server.stop();
		await app.dispose();
		process.exit(0);
	});
