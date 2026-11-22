import type {
	Empty,
	GraxiaPlugin,
	HookReturn,
	MaybePromise,
	RequestState,
} from '@softistx/graxia';
import type {
	DocumentNode,
	FieldNode,
	GraphQLSchema,
	OperationTypeNode,
} from 'graphql';
import type { SubgraphError } from '../errors';
import type { TransportInit } from '../executor/call';
import type { SubgraphResult } from '../executor/response';

/** The phases only a router has, in the order a request meets them. */
export type RouterPhase =
	| 'onSupergraph'
	| 'onPlan'
	| 'onSubgraphRequest'
	| 'onSubgraphResponse'
	| 'onSubgraphError';

/** One JSON `POST` to a subgraph, as a {@link SubgraphFetch} receives it. */
export type SubgraphFetchInit = TransportInit;

/**
 * What sends a call to a subgraph: Bun's `fetch` fits, and so does the
 * `fetch` of a test double. The router reads the response as a GraphQL
 * response, whatever its status.
 */
export type SubgraphFetch = (
	url: string,
	init: SubgraphFetchInit,
) => Promise<Response>;

/** A supergraph the router serves. */
export interface SupergraphInfo {
	/** The SHA-256 of the supergraph SDL, in hexadecimal. */
	readonly id: string;
	/** The supergraph SDL. */
	readonly sdl: string;
	/** The public API schema: what clients query. */
	readonly schema: GraphQLSchema;
	/** The subgraphs behind it, with the url the router calls. */
	readonly subgraphs: readonly {
		readonly name: string;
		readonly url: string;
	}[];
}

/** `onSupergraph`: the supergraph about to be served. */
export interface OnSupergraphPayload extends SupergraphInfo {
	/** The supergraph it replaces; absent at the first load. */
	readonly previous?: SupergraphInfo;
}

/** `onPlan`: one step of the plan of an operation, about to be fetched. */
export interface OnPlanPayload<Ctx = Empty> {
	/** `root`: fields of the operation's root type. `entity`: fields of a type another subgraph completes. */
	readonly kind: 'root' | 'entity';
	/** The type the fields belong to: `Query`, `Mutation`, or the entity's type. */
	readonly typeName: string;
	/** A root step: the subgraph that is fetched. An entity step: the subgraph the objects came from. */
	readonly subgraph: string;
	/** A root step: the root fields as sent to the subgraph. An entity step: the client's field whose objects the step completes. */
	readonly fieldNodes: readonly FieldNode[];
	/** The operation's context. */
	readonly context: Ctx;
	/** The operation's state: what `onRequest` and the other core hooks wrote is readable. */
	readonly state: RequestState;
}

/** After-hook of `onPlan`. */
export interface OnPlanDone {
	/** The subgraphs the step fetches, in order. */
	readonly subgraphs: readonly string[];
}

/** `onSubgraphRequest`: one call to a subgraph, about to be sent. */
export interface OnSubgraphRequestPayload {
	/** The subgraph's name, as composed. */
	readonly subgraph: string;
	/** The endpoint the default `fetch` calls. */
	readonly url: string;
	/** The operation sent to the subgraph. */
	readonly document: DocumentNode;
	readonly variables: Readonly<Record<string, unknown>>;
	readonly operationType: OperationTypeNode;
	/**
	 * How the call is sent: `http`, a JSON `POST` per call (queries and
	 * mutations); `sse` and `ws`, a subscription over server-sent events or
	 * graphql-transport-ws. Over `ws` the router moves `x-graxia-subgraph-token`
	 * into the `connection_init` payload, and `fetch` is not used.
	 */
	readonly transport: 'http' | 'sse' | 'ws';
	/**
	 * The headers of the call: set, append or delete. They start with the
	 * router's own (`content-type`, `accept`, its `x-request-id`) and the client
	 * headers `propagate` allows. With `keys`, the router sets
	 * `x-graxia-subgraph-token` after the hook of every plugin.
	 */
	readonly headers: Headers;
	/** The JSON body of the call, as it is sent and as `keys` signs it. */
	readonly body: string;
	/** Aborted by the router's timeout, or when the client leaves. */
	readonly signal: AbortSignal;
	/** `1` for the first call, `2` for the first retry (see `onSubgraphError`). */
	readonly attempt: number;
	/** The operation's state. */
	readonly state: RequestState;
	/** What sends the call if no later hook replaces it: the last one set, else the router's own. */
	readonly fetch: SubgraphFetch;
	/** Replaces what sends the call. Read `fetch` to wrap it. */
	setFetch(fetch: SubgraphFetch): void;
	/**
	 * Answers in place of the subgraph and ends the stage: the hooks of later
	 * plugins do not run, the call is not sent, and neither
	 * `onSubgraphResponse` nor `onSubgraphError` runs.
	 */
	respond(result: SubgraphResult): void;
}

/** After-hook of `onSubgraphRequest`: how the call ended. */
export interface OnSubgraphRequestDone {
	/** The result, when there is one: the subgraph's, or the one a hook gave. */
	readonly result: SubgraphResult | undefined;
	/** What the call failed with, when it failed: a `SubgraphError`, or what a hook threw. */
	readonly error: unknown;
	/** Whether the call is about to be sent again. */
	readonly retried: boolean;
}

/** `onSubgraphResponse`: the GraphQL response a subgraph gave. */
export interface OnSubgraphResponsePayload {
	readonly subgraph: string;
	/** The HTTP status of the response. */
	readonly status: number;
	/** The headers of the response. */
	readonly headers: Headers;
	/** The result as it stands when read: the subgraph's, or the one an earlier hook set. */
	readonly result: SubgraphResult;
	/** From the call being sent to its body being read, in milliseconds. */
	readonly durationMs: number;
	readonly state: RequestState;
	setResult(result: SubgraphResult): void;
}

/** `onSubgraphError`: a call that failed (unreachable, timed out, or answered something that is not a GraphQL response). */
export interface OnSubgraphErrorPayload {
	readonly subgraph: string;
	readonly error: SubgraphError;
	/** The number of the call that failed, from `1`. */
	readonly attempt: number;
	/** What the call was: a mutation may have been applied before it failed. */
	readonly operationType: OperationTypeNode;
	readonly state: RequestState;
	/**
	 * Sends the call again and ends the stage. Ignored once the call was sent
	 * `MAX_SUBGRAPH_ATTEMPTS` times: the error then stands.
	 */
	retry(): void;
	/** Answers in place of the subgraph and ends the stage. */
	setResult(result: SubgraphResult): void;
}

/**
 * A router plugin: a graxia plugin with the five phases of a router. Build
 * one with `defineRouterPlugin`. `createRouter` takes it in `plugins`, beside
 * plain graxia plugins.
 */
export interface RouterPlugin<
	Ctx = Empty,
	Added = Empty,
	Name extends string = string,
> extends GraxiaPlugin<Ctx, Added, Name> {
	/** Runs when a supergraph is about to be served, awaited; outside any request. */
	onSupergraph?(payload: OnSupergraphPayload): MaybePromise<void>;
	/** Runs per plan step, before its fetches. Synchronous: planning does not wait. */
	onPlan?(
		payload: OnPlanPayload<Ctx & Added>,
	): void | ((done: OnPlanDone) => void);
	onSubgraphRequest?(
		payload: OnSubgraphRequestPayload,
	): HookReturn<OnSubgraphRequestDone>;
	onSubgraphResponse?(payload: OnSubgraphResponsePayload): MaybePromise<void>;
	onSubgraphError?(payload: OnSubgraphErrorPayload): MaybePromise<void>;
}
