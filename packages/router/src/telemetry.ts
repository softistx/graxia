import { createRequire } from 'node:module';

/** The span of `@softistx/telemetry` as far as the router reads it, described structurally so the declarations never import the optional peer. */
export interface RouterSpan {
	/** `sampled` is false for a detached span (nothing installed) and for a sampled-out trace. */
	readonly context: { readonly sampled: boolean };
	attribute(name: string, value: unknown): void;
	fail(failure: unknown): void;
	/** Ends and emits the span; idempotent. */
	end(): void;
	/** Runs `fn` with this span current, so spans started inside are its children. */
	run<T>(fn: () => T): T;
	/** The `traceparent` header that continues this span's trace. */
	traceparent(): string;
}

/** The options of `startSpan` the router sets. */
interface StartOptions {
	kind: 'internal' | 'client';
	attributes?: Record<string, string | number | boolean>;
}

/** The module `@softistx/telemetry`, as far as the router reads it. */
interface TelemetryApi {
	startSpan(name: string, options?: StartOptions): RouterSpan;
	withTelemetry<T>(telemetry: unknown, fn: () => T): T;
}

/** What the router opens spans with: the optional peer, and the `telemetry.instance` of the options. */
export interface RouterTelemetry {
	/** Starts a span, a child of the current one; a child of `parent` when one is given. */
	start(
		name: string,
		options: StartOptions,
		parent?: RouterSpan | undefined,
	): RouterSpan;
}

/** The names of the router's spans and of their attributes. */
export const SPAN = {
	plan: 'graphql.router.plan',
	subgraphRequest: 'graphql.subgraph.request',
} as const;

/** The attributes of the router's spans. */
export const ATTR = {
	planCache: 'graxia.plan.cache',
	planSteps: 'graxia.plan.steps',
	planGeneration: 'graxia.supergraph.id',
	operationName: 'graphql.operation.name',
	subgraph: 'graxia.subgraph.name',
	status: 'graxia.subgraph.status',
	transport: 'graxia.subgraph.transport',
	attempt: 'graxia.subgraph.attempt',
} as const;

/** Loads `@softistx/telemetry`, or `undefined` when it is not installed. */
function load(): TelemetryApi | undefined {
	try {
		return createRequire(import.meta.url)(
			'@softistx/telemetry',
		) as TelemetryApi;
	} catch {
		return undefined;
	}
}

/**
 * The spans of a router, from its `telemetry` option (core's): `undefined`
 * when it is `false` or when `@softistx/telemetry`, an optional peer, is not
 * installed (`api` is `null` then). Without an installed or given `Telemetry` the spans are detached
 * no-ops, as core's are.
 */
export function createRouterTelemetry(
	option: unknown,
	api: TelemetryApi | null = load() ?? null,
): RouterTelemetry | undefined {
	if (option === false || !api) return undefined;
	const instance =
		typeof option === 'object' && option !== null
			? (option as { instance?: unknown }).instance
			: undefined;
	return {
		start(name, options, parent) {
			const open = () =>
				parent
					? parent.run(() => api.startSpan(name, options))
					: api.startSpan(name, options);
			return instance === undefined
				? open()
				: api.withTelemetry(instance, open);
		},
	};
}
