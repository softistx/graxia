import { resolveLimits } from '../document/parse';
import { orderPlugins } from '../plugins/order';
import { resolveTelemetry } from '../telemetry/options';
import { resolveTrusted } from '../trusted/options';
import { type CheckableOptions, resolve } from './resolve-options';

/** @internal Every option check `createGraxia` runs before it builds anything; returns what it resolved. */
export function validateOptions(options: CheckableOptions) {
	const resolved = resolve(options);
	const documentLimits = resolveLimits(options.limits);
	const trusted = resolveTrusted(options.trustedDocuments);
	resolveTelemetry(options.telemetry);
	orderPlugins(options.plugins ?? []);
	return { resolved, documentLimits, trusted };
}

/**
 * Checks the options of {@link createGraxia} without a schema and without
 * starting anything: no plugin `setup` runs, no server listens. Throws the
 * `GraxiaConfigError` `createGraxia` would throw for the same options (a bad
 * `path`, `limits`, `batching`, `trustedDocuments`, `telemetry`, a duplicate
 * plugin name, …). Checks that need the schema (the `@cost` directive clash)
 * run only when `schema` is given.
 *
 * @example
 * checkGraxiaOptions({ path: '/graphql', limits: { bodyBytes: 1_000_000 } });
 */
export function checkGraxiaOptions(options: CheckableOptions): void {
	validateOptions(options);
}
