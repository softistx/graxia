import { UsageError } from './args';

const DEFAULT_PORT = 4000;

/** Port in the config, else `PORT`, else 4000. A `PORT` that is not a port is a usage error, never a silent 4000. */
export function portOf(configured: number | undefined): number {
	if (configured !== undefined) return configured;
	const fromEnv = process.env['PORT'];
	if (fromEnv === undefined || fromEnv === '') return DEFAULT_PORT;
	const port = /^\d+$/.test(fromEnv) ? Number(fromEnv) : Number.NaN;
	if (!Number.isInteger(port) || port > 65_535)
		throw new UsageError(
			`PORT must be a whole number from 0 to 65535, got ${JSON.stringify(fromEnv)}`,
		);
	return port;
}
