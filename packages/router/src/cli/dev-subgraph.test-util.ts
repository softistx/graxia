// A subgraph process for the dev tests: writes its pid to PIDFILE, then answers every request on PORT.
// NOSERVE=1 never listens (a subgraph that does not come up); IGNORE_TERM=1 ignores SIGTERM.
import { writeFileSync } from 'node:fs';

writeFileSync(process.env['PIDFILE'] as string, String(process.pid));
console.log('subgraph up');
if (process.env['IGNORE_TERM']) process.on('SIGTERM', () => {});
if (process.env['NOSERVE']) setInterval(() => {}, 1000);
else
	Bun.serve({
		port: Number(process.env['PORT']),
		hostname: '127.0.0.1',
		fetch: () => Response.json({ data: { __typename: 'Query' } }),
	});
