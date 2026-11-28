import { createShop } from './shop';
import { keyFromEnv } from './subgraphs/keys';

/**
 * Serves the shop on one port, `PORT` (4000): `/graphql` (HTTP, server-sent
 * events and `graphql-transport-ws`), the probes `/healthz` and `/readyz`, and
 * MCP at `/mcp`. The router's `serve` mounts the extra route and keeps the
 * socket upgrade.
 */
const shop = await createShop({ key: keyFromEnv() });
const api = shop.router.serve({
	port: Number(process.env['PORT'] ?? 4000),
	// Subscriptions idle between events.
	idleTimeout: 0,
	routes: {
		'/mcp': (request, server) => shop.mcp.fetch(request, { server }),
	},
});
console.log(`shop listening on http://localhost:${api.port}/graphql`);
console.log(`MCP on http://localhost:${api.port}/mcp`);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
	process.on(signal, async () => {
		await shop.dispose();
		await api.stop();
		process.exit(0);
	});
