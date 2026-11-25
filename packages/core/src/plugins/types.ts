import type {
	DocumentNode,
	ExecutionArgs,
	ExperimentalIncrementalExecutionResults,
	execute,
	GraphQLError,
	GraphQLSchema,
	LegacyExperimentalIncrementalExecutionResults,
	subscribe,
	ValidationRule,
} from 'graphql';
import type { RequestState } from './state';

/** The empty context: no keys. */
export type Empty = Record<never, never>;

/** A value or a promise of it. */
export type MaybePromise<T> = T | Promise<T>;

/** Lifecycle stages, in pipeline order. */
export type HookStage =
	| 'onRequest'
	| 'onConnect'
	| 'onParams'
	| 'onParse'
	| 'onValidate'
	| 'onContext'
	| 'onExecute'
	| 'onSubscribe'
	| 'onResultChunk'
	| 'onResponse';

/** What a hook may return: nothing, or an after-hook run in reverse order. */
export type HookReturn<Done> = MaybePromise<
	void | ((done: Done) => MaybePromise<void>)
>;

/** Result of `execute` or `subscribe` (single result or incremental/stream). */
export type ExecutionOutput =
	| Awaited<ReturnType<typeof execute>>
	| Awaited<ReturnType<typeof subscribe>>
	| ExperimentalIncrementalExecutionResults
	| LegacyExperimentalIncrementalExecutionResults;
/** A replaceable parse function. */
export type ParseFn = (source: string) => DocumentNode;
/** A replaceable validation function. */
export type ValidationFn = (
	schema: GraphQLSchema,
	document: DocumentNode,
	rules: readonly ValidationRule[],
) => readonly GraphQLError[];
/** A replaceable execute (or subscribe) function. */
export type ExecuteFn = (args: ExecutionArgs) => MaybePromise<ExecutionOutput>;

/** GraphQL request parameters, as parsed from the transport. */
export interface GraphQLParams {
	query?: string;
	/** A persisted document's id (GraphQL over HTTP `documentId`); with `trustedDocuments` it is replaced by `query` before `onParams`. */
	documentId?: string;
	operationName?: string;
	variables?: Record<string, unknown>;
	extensions?: Record<string, unknown>;
}

/** Fields every request-scoped payload carries. */
export interface BasePayload {
	request: Request;
	state: RequestState;
	/**
	 * Headers merged into the final response, whichever it is (the result, a
	 * 4xx, a short-circuit). `set-cookie` and `vary` are appended; any other
	 * header is set only when the response does not carry it.
	 */
	responseHeaders: Headers;
}

/**
 * The host context of a request: a copy graxia made of what the host passed
 * to `fetch`, `upgrade` or `serve({ serverContext })`, with `server` added and,
 * over a WebSocket, `connectionParams`. Untyped (`unknown` values). Read-only:
 * do not mutate it. A copy is made per HTTP request; over a socket `onRequest`
 * sees the copy stored at the upgrade (a change there reaches every later
 * operation of that socket), while `onParse` and `onValidate` get a fresh
 * copy per operation.
 */
export interface WithServerContext {
	readonly serverContext: Readonly<Record<string, unknown>>;
}

/** `onRequest`: `respond` ends the stage; later hooks are skipped. */
export interface OnRequestPayload extends BasePayload, WithServerContext {
	respond(response: Response): void;
}
/** After-hook of `onRequest`. */
export interface OnRequestDone {
	response: Response | undefined;
}

/**
 * `onConnect`: a WebSocket's `connection_init`, before the acknowledgement
 * and before `subscriptions.ws.onConnect`. `refuse` closes the socket with
 * 4401 `Unauthorized` and ends the stage; later plugins' hooks and the
 * option do not run. Throwing an `exposedError` closes with 4403, any other
 * error with 1011 (reported to `onUnexpected`).
 */
export interface OnConnectPayload extends WithServerContext {
	/** The upgrade request (the `onRequest` hooks already ran on it). */
	request: Request;
	/** The upgrade request's state, shared with every operation of the socket. */
	state: RequestState;
	/** The `payload` of `connection_init`, `undefined` when it sent none. */
	connectionParams: Readonly<Record<string, unknown>> | undefined;
	/** Refuses the connection: the socket closes with 4401 `Unauthorized`. */
	refuse(): void;
}

/** What `onParams` reads: the request's params and, over a socket, its init payload. */
export interface OnParamsInput {
	params: GraphQLParams;
	/**
	 * The client's `connection_init` payload, set only for an operation over a
	 * WebSocket (never over HTTP or SSE, whatever the request's headers say).
	 * `undefined` therefore means "not a socket operation" or "the socket
	 * opened without a payload".
	 */
	connectionParams?: Readonly<Record<string, unknown>>;
}

/** `onParams`: replace the params or answer directly. */
export interface OnParamsPayload extends BasePayload, OnParamsInput {
	setParams(params: GraphQLParams): void;
	respond(response: Response): void;
}
/** After-hook of `onParams`. */
export interface OnParamsDone {
	params: GraphQLParams;
}

/** `onParse`: swap the parser or provide the document (skips parsing). */
export interface OnParsePayload extends BasePayload, WithServerContext {
	params: GraphQLParams;
	setParseFn(fn: ParseFn): void;
	setDocument(document: DocumentNode): void;
}
/** After-hook of `onParse`. */
export interface OnParseDone {
	document: DocumentNode | undefined;
}

/** `onValidate`: swap the validator, add a rule, provide the errors (skips validation), or refuse the document. */
export interface OnValidatePayload extends BasePayload, WithServerContext {
	schema: GraphQLSchema;
	document: DocumentNode;
	setValidationFn(fn: ValidationFn): void;
	addRule(rule: ValidationRule): void;
	/**
	 * Provides the validation result and skips validation. Later hooks still
	 * run and the last `setResult` wins, so a plugin after this one (a
	 * validation cache) can replace the errors: to deny access, use `refuse`.
	 */
	setResult(errors: readonly GraphQLError[]): void;
	/**
	 * Refuses the document with these errors and ends the stage, as `respond`
	 * ends `onRequest`: the hooks of later plugins do not run, so none can
	 * replace the refusal, and validation is skipped. The after-hooks of the
	 * plugins that ran before still run. For a decision that is about the
	 * caller, not the document (authorization).
	 *
	 * @throws {GraxiaConfigError} when `errors` is empty.
	 */
	refuse(errors: readonly GraphQLError[]): void;
}
/** After-hook of `onValidate`. */
export interface OnValidateDone {
	errors: readonly GraphQLError[] | undefined;
	/**
	 * `true` when a plugin ended the stage with `refuse(errors)`: `errors` is
	 * then that refusal, a decision about the caller, not the validation result
	 * of the document. It stays visible for loggers; a validation cache must not
	 * store it (the same document may be allowed for another caller). Absent
	 * otherwise.
	 */
	refused?: true;
}

/** `onContext`: read the context built so far; return an object to merge into it. */
export interface OnContextPayload<Ctx = Empty> extends BasePayload {
	context: Ctx;
}

/** `onExecute` / `onSubscribe`: swap the function or provide the result (skips it). */
export interface OnExecutePayload<Ctx = Empty> extends BasePayload {
	args: ExecutionArgs & { contextValue: Ctx };
	/**
	 * The function that runs if no later hook replaces it: the last one set by an
	 * earlier hook, else graxia's own (`execute`, the incremental executor or
	 * `subscribe`). Read it to wrap it: `setExecuteFn((a) => wrap(executeFn(a)))`.
	 * Graphql's own errors stay recognised by masking when it runs.
	 */
	readonly executeFn: ExecuteFn;
	setExecuteFn(fn: ExecuteFn): void;
	setResult(result: ExecutionOutput): void;
}
/** After-hook of `onExecute` / `onSubscribe`. */
export interface OnExecuteDone {
	/** The result as it stands when read: what was executed, or what an earlier after-hook set. Read-only: replace it with `setResult`. */
	readonly result: ExecutionOutput | undefined;
	setResult(result: ExecutionOutput): void;
}
/** Payload of `onSubscribe`; same shape as `onExecute`. */
export type OnSubscribePayload<Ctx = Empty> = OnExecutePayload<Ctx>;

/** `onResultChunk`: one result chunk about to be sent; `setChunk` replaces it. */
export interface OnResultChunkPayload extends BasePayload {
	chunk: unknown;
	setChunk(chunk: unknown): void;
}

/** `onResponse`: the final response; `setResponse` replaces it. */
export interface OnResponsePayload extends BasePayload {
	response: Response;
	setResponse(response: Response): void;
}

/** Passed to `setup`. */
export interface SetupApi {
	/** The instance's schema, the one `createGraxia({ schema })` was given. */
	schema: GraphQLSchema;
	/** Names of every plugin of the `plugins` option, in execution order (a package's `internalPlugins` are not listed). */
	plugins: readonly string[];
	/** Subscription transports the instance has on (its resolved `subscriptions` options). */
	transports: { readonly sse: boolean; readonly ws: boolean };
}

/**
 * A graxia plugin. `Ctx` is the context the plugin needs; `Added` is what its
 * `onContext` adds to it; `Name` is its literal name, which the context check
 * quotes. Build one with `definePlugin`.
 */
export interface GraxiaPlugin<
	Ctx = Empty,
	Added = Empty,
	Name extends string = string,
> {
	name: Name;
	enforce?: 'pre' | 'post' | undefined;
	/** Runs once at engine init, awaited. */
	setup?(api: SetupApi): MaybePromise<void>;
	/**
	 * Exempts a `GET` request from the CSRF header check (and only from it: the
	 * `Origin` check and the path and method checks still apply). Consulted for
	 * `GET` only, before `onRequest`. The exempt request must be answered by a
	 * plugin's `onRequest` through `respond`; if none does, core refuses it with
	 * the 403 `CSRF_HEADER_REQUIRED` it would have given, so an exempt request
	 * never executes an operation. A predicate that throws counts as `false`
	 * (reported to `onUnexpected`).
	 */
	csrfExempt?(request: Request): boolean;
	onRequest?(payload: OnRequestPayload): HookReturn<OnRequestDone>;
	/**
	 * Runs at `connection_init` of a WebSocket, to check a token in its
	 * payload before the socket is acknowledged. No after-hook.
	 */
	onConnect?(payload: OnConnectPayload): MaybePromise<void>;
	onParams?(payload: OnParamsPayload): HookReturn<OnParamsDone>;
	onParse?(payload: OnParsePayload): HookReturn<OnParseDone>;
	onValidate?(payload: OnValidatePayload): HookReturn<OnValidateDone>;
	/** The returned object is shallow-merged into the context. */
	onContext?(payload: OnContextPayload<Ctx>): MaybePromise<void | Added>;
	onExecute?(payload: OnExecutePayload<Ctx & Added>): HookReturn<OnExecuteDone>;
	onSubscribe?(
		payload: OnSubscribePayload<Ctx & Added>,
	): HookReturn<OnExecuteDone>;
	onResultChunk?(payload: OnResultChunkPayload): MaybePromise<void>;
	onResponse?(payload: OnResponsePayload): MaybePromise<void>;
	/**
	 * Runs once when `graxia.dispose()` finishes draining, in reverse plugin
	 * order: close the connections and timers the plugin opened in `setup`.
	 */
	onDispose?(): MaybePromise<void>;
	/** @internal phantom carriers for type inference. */
	readonly '~ctx'?: Ctx;
	readonly '~added'?: Added;
}
