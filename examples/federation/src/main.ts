import { createShop } from './shop';
import { keyFromEnv } from './subgraphs/keys';

/**
 * Serves the shop: the API at `PORT` (4000) with the probes `/healthz` and
 * `/readyz`, and MCP on its own port, `MCP_PORT` (4010), at `/mcp`. (The
 * router's `serve` owns the first server; a host that wants one port mounts
 * both in its own `Bun.serve`, as the router's MCP guide shows.)
 */
const shop = await createShop({ key: keyFromEnv() });
const api = shop.router.serve({
	port: Number(process.env['PORT'] ?? 4000),
	// Subscriptions idle between events.
	idleTimeout: 0,
});
const mcp = Bun.serve({
	port: Number(process.env['MCP_PORT'] ?? 4010),
	routes: {
		'/mcp': (request, server) => shop.mcp.fetch(request, { server }),
	},
	fetch: () => new Response('Not found', { status: 404 }),
});
console.log(`shop listening on http://localhost:${api.port}/graphql`);
console.log(`MCP on http://localhost:${mcp.port}/mcp`);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
	process.on(signal, async () => {
		await shop.dispose();
		await Promise.all([api.stop(), mcp.stop()]);
		process.exit(0);
	});
