import { z } from 'zod';
import { shown } from '../resolve';

/** The longest delay a timer holds, in milliseconds: about 24.8 days. */
export const MAX_TIMER_MS = 2_147_483_647;

/**
 * A value that passes `test`, or the issue "`path` must be <expected>; got
 * <value>". `expected` ends with an example, so each message names a fix.
 */
export function must<T>(
	test: (value: unknown) => boolean,
	expected: string,
): z.ZodType<T> {
	return z.custom<T>(test, {
		error: (issue) => `must be ${expected}; got ${shown(issue.input)}.`,
	});
}

/** A whole number from `min` to `max`. */
export function whole(min: number, max: number, example: string) {
	return must<number>(
		(value) =>
			Number.isInteger(value) &&
			(value as number) >= min &&
			(value as number) <= max,
		`a whole number from ${min} to ${max}, such as ${example}`,
	);
}

/** A whole number from `min` up to a timer's limit. */
export const count = (min: number, example: string) =>
	whole(min, MAX_TIMER_MS, example);

/** A whole number from `min`, or `false`. */
export const countOrFalse = (min: number, example: string) =>
	z.union([z.literal(false), count(min, example)], {
		error: (issue) =>
			`must be a whole number of at least ${min} or false, such as ${example}; got ${shown(issue.input)}.`,
	});

/** A boolean. */
export const flag = (example: string) =>
	must<boolean>(
		(value) => typeof value === 'boolean',
		`true or false, such as ${example}`,
	);

/** A function. */
export const fn = (example: string) =>
	must<(...args: never[]) => unknown>(
		(value) => typeof value === 'function',
		`a function, such as ${example}`,
	);

/** A non-empty string. */
export const text = (example: string) =>
	must<string>(
		(value) => typeof value === 'string' && value.trim() !== '',
		`a non-empty string, such as ${example}`,
	);

/** A string of the given set. */
export const oneOf = <const T extends readonly string[]>(values: T) =>
	must<T[number]>(
		(value) => values.includes(value as string),
		`one of ${values.map((v) => `"${v}"`).join(', ')}`,
	);

/** An object (not null, not an array). */
export function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An absolute http or https url with no credentials. */
export function isHttpUrl(value: unknown): boolean {
	if (typeof value !== 'string' || !URL.canParse(value)) return false;
	const url = new URL(value);
	return (
		(url.protocol === 'http:' || url.protocol === 'https:') &&
		url.username === '' &&
		url.password === ''
	);
}

/** An http(s) url whose message says so, with `example`. */
export const httpUrl = (example: string) =>
	must<string>(
		isHttpUrl,
		`an absolute http(s) URL with no credentials, such as ${example}`,
	);

/** The closest of `known` to `key`, when one is a typo away: "did you mean". */
function nearest(key: string, known: readonly string[]): string | undefined {
	const lower = key.toLowerCase();
	return known.find(
		(name) =>
			name.toLowerCase() === lower ||
			(Math.abs(name.length - key.length) <= 2 &&
				(name.startsWith(lower.slice(0, 3)) ||
					lower.startsWith(name.slice(0, 3)))),
	);
}

/** What a key the object does not have says: the keys it has, and the likeliest one. */
function unknownKeys(
	keys: readonly string[],
	known: readonly string[],
): string {
	const list = keys.map((key) => `"${key}"`).join(', ');
	const guess = nearest(keys[0] ?? '', known);
	const hint = guess ? ` Did you mean "${guess}"?` : '';
	return `has no key ${list}.${hint} Its keys are: ${known.join(', ')}.`;
}

/** An object with exactly these keys: another key is refused with the keys it has, a non-object with what it looks like. */
export function shape<S extends z.ZodRawShape>(keys: S, example: string) {
	const known = Object.keys(keys);
	return z.strictObject(keys, {
		error: (issue) => {
			if (issue.code === 'unrecognized_keys')
				return unknownKeys(issue.keys, known);
			if (issue.code === 'invalid_type')
				return `must be an object, such as ${example}; got ${shown(issue.input)}.`;
			return undefined;
		},
	});
}

/**
 * A value whose schema depends on its shape: `select` returns the schema to
 * run, or the message of a value no schema fits. The issues of the chosen
 * schema keep their own paths.
 */
export function byShape<T>(
	select: (value: unknown) => z.ZodType | string,
): z.ZodType<T> {
	return z.unknown().superRefine((value, ctx) => {
		const schema = select(value);
		if (typeof schema === 'string') {
			ctx.addIssue({ code: 'custom', message: schema });
			return;
		}
		const result = schema.safeParse(value);
		if (!result.success)
			for (const issue of result.error.issues) ctx.addIssue(issue as never);
	}) as unknown as z.ZodType<T>;
}
