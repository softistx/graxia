/**
 * Internal helpers shared across the router's modules; not exported from the
 * package.
 */

/** The longest delay a timer holds, in milliseconds: about 24.8 days. */
export const MAX_TIMER_MS = 2_147_483_647;

/** An object: not `null`, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
