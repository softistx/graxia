import { z } from 'zod';
import { isRecord, MAX_TIMER_MS } from '../internal';
import {
	byShape,
	count,
	countOrFalse,
	flag,
	fn,
	must,
	oneOf,
	shape,
	whole,
} from './kit';

const FALSE = z.literal(false);

/** A boolean, or the options of a feature. */
function flagOr(options: z.ZodType, example: string) {
	return byShape((value) =>
		typeof value === 'boolean'
			? z.boolean()
			: isRecord(value)
				? options
				: `must be true, false or an object, such as ${example}.`,
	);
}

const LIMITS = shape(
	{
		bodyBytes: count(1, '1048576').optional(),
		tokens: countOrFalse(1, '15000').optional(),
		nesting: countOrFalse(1, '1000').optional(),
		depth: countOrFalse(1, '12').optional(),
		aliases: countOrFalse(1, '30').optional(),
		directives: countOrFalse(1, '50').optional(),
		rootFields: countOrFalse(1, '20').optional(),
		cost: byShape((value) =>
			value === false
				? FALSE
				: shape(
						{
							max: count(1, '5000').optional(),
							defaultListSize: count(1, '10').optional(),
							objectCost: count(0, '1').optional(),
							scalarCost: count(0, '0').optional(),
						},
						'{ max: 5000 }',
					),
		).optional(),
	},
	'{ depth: 12, cost: { max: 5000 } }',
);

const CACHE = byShape((value) =>
	value === false
		? FALSE
		: shape(
				{
					maxBytes: count(1, '1048576').optional(),
					max: count(1, '1000').optional(),
					ttlMs: count(1, '60000').optional(),
					now: fn('Date.now').optional(),
				},
				'{ max: 1000, ttlMs: 60000 }',
			),
);

const CACHES = byShape((value) =>
	value === false
		? FALSE
		: shape(
				{ parse: CACHE.optional(), validation: CACHE.optional() },
				'{ parse: { max: 1000 }, validation: false }',
			),
);

const BATCHING = flagOr(
	shape({ limit: count(1, '10') }, '{ limit: 10 }'),
	'{ limit: 10 }',
);

const UPLOADS = flagOr(
	shape(
		{
			bodyBytes: count(1, '16777216').optional(),
			fileBytes: count(1, '8388608').optional(),
			files: count(1, '10').optional(),
		},
		'{ files: 10 }',
	),
	'{ files: 10 }',
);

const WS = flagOr(
	shape(
		{
			connectionInitWaitTimeout: count(1, '3000').optional(),
			keepAliveMs: whole(0, MAX_TIMER_MS, '12000').optional(),
			maxPayloadBytes: count(1, '1048576').optional(),
			onConnect: fn('({ connectionParams }) => true').optional(),
			onDisconnect: fn('() => {}').optional(),
		},
		'{ keepAliveMs: 12000 }',
	),
	'{ keepAliveMs: 12000 }',
);

const SSE = flagOr(
	shape(
		{ keepAliveMs: whole(0, MAX_TIMER_MS, '12000').optional() },
		'{ keepAliveMs: 12000 }',
	),
	'{ keepAliveMs: 12000 }',
);

const SUBSCRIPTIONS = shape(
	{
		sse: SSE.optional(),
		ws: WS.optional(),
		refusalFix: fn('({ sse, ws }) => "Use the gateway."').optional(),
	},
	'{ sse: true, ws: { keepAliveMs: 12000 } }',
);

const INCREMENTAL = flagOr(
	shape(
		{ format: oneOf(['graphql17', 'legacy']).optional() },
		'{ format: "graphql17" }',
	),
	'{ format: "graphql17" }',
);

const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const SAME_ORIGIN = flagOr(
	shape(
		{
			allowedOrigins: must<string[]>(
				(value) =>
					Array.isArray(value) &&
					value.every(
						(origin) =>
							typeof origin === 'string' &&
							URL.canParse(origin) &&
							new URL(origin).origin === origin,
					),
				'a list of origins with no path, such as ["https://app.example.com"]',
			).optional(),
			crossOrigin: oneOf(['refuse', 'json', 'allow']).optional(),
			onRefused: fn('() => undefined').optional(),
		},
		'{ allowedOrigins: ["https://app.example.com"] }',
	),
	'{ allowedOrigins: ["https://app.example.com"] }',
);

const CSRF = byShape((value) =>
	value === false
		? FALSE
		: shape(
				{
					requireHeader: byShape((header) =>
						typeof header === 'boolean'
							? z.boolean()
							: must<string[]>(
									(names) =>
										Array.isArray(names) &&
										names.length > 0 &&
										names.every(
											(name) => typeof name === 'string' && HEADER.test(name),
										),
									'true, false or a non-empty list of header names, such as ["x-graphql-csrf"]',
								),
					).optional(),
					sameOrigin: SAME_ORIGIN.optional(),
				},
				'{ requireHeader: true }',
			),
);

const TRUSTED = z.looseObject(
	{
		apq: flag('true').optional(),
		mode: oneOf(['strict', 'mixed']).optional(),
		extractKey: fn('(params) => params.extensions?.id').optional(),
	},
	{ error: () => 'must be an object, such as { mode: "strict", manifest }.' },
);

const TELEMETRY = byShape((value) =>
	value === false
		? FALSE
		: z.looseObject({
				operationSpans: flag('true').optional(),
				document: flag('false').optional(),
				propagate: flag('true').optional(),
			}),
);

/** The options core owns; the router passes them to `createGraxia` unchanged. */
export const CORE_KEYS = {
	path: byShape((value) =>
		value === false
			? FALSE
			: must<string>(
					(path) => typeof path === 'string' && path.startsWith('/'),
					'a path that starts with "/" or false, such as "/graphql"',
				),
	).optional(),
	context: fn('({ request }) => ({ user })').optional(),
	asyncContext: flag('true').optional(),
	shutdownTimeout: whole(0, MAX_TIMER_MS, '10000').optional(),
	plugins: must<unknown[]>(
		(value) => Array.isArray(value) && value.every(isRecord),
		'a list of plugins, such as [useAuth()]',
	).optional(),
	limits: LIMITS.optional(),
	caches: CACHES.optional(),
	batching: BATCHING.optional(),
	uploads: UPLOADS.optional(),
	subscriptions: SUBSCRIPTIONS.optional(),
	incremental: INCREMENTAL.optional(),
	csrf: CSRF.optional(),
	trustedDocuments: TRUSTED.optional(),
	telemetry: TELEMETRY.optional(),
	introspection: flag('false').optional(),
	suggestions: flag('false').optional(),
	onUnexpected: byShape((value) =>
		value === false ? FALSE : fn('(error) => log(error)'),
	).optional(),
	maskError: fn('(error) => error').optional(),
	maskErrors: flag('true').optional(),
	errorHttp: flag('true').optional(),
};
