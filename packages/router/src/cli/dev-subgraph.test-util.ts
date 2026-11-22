// A subgraph process for the dev tests: writes its pid to PIDFILE, then answers every request on PORT.
import { writeFileSync } from 'node:fs';

writeFileSync(process.env['PIDFILE'] as string, String(process.pid));
console.log('subgraph up');
Bun.serve({
	port: Number(process.env['PORT']),
	hostname: '127.0.0.1',
	fetch: () => Response.json({ data: { __typename: 'Query' } }),
});
