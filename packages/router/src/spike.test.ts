/**
 * S30, the M7 gate: `@graphql-tools/federation` on graphql 17 under Bun, with
 * graxia as the executor of the stitched schema. Nothing here is the router's
 * design; each block answers one question of docs/plan.md ("M7 Federation
 * and router", R7 to R9 and the open unknowns), and the answers are in the
 * findings table of the slice's pull request.
 *
 * A check that upstream cannot pass today stays as `test.failing`, with the
 * reason beside it: the day it passes, the suite turns red and the note goes.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { codegen } from '@graphql-codegen/core';
import * as typescriptPlugin from '@graphql-codegen/typescript';
import * as resolversPlugin from '@graphql-codegen/typescript-resolvers';
import { serve as serveAudit } from '@graphql-hive/federation-gateway-audit';
import { getStitchedSchemaFromSupergraphSdl } from '@graphql-tools/federation';
import {
	createGraxia,
	createPubSub,
	createSchema,
	type Graxia,
	type GraxiaSocketData,
} from '@softistx/graxia';
import {
	buildASTSchema,
	type DocumentNode,
	execute,
	GraphQLDeferDirective,
	type GraphQLResolveInfo,
	GraphQLSchema,
	GraphQLStreamDirective,
	getOperationAST,
	parse,
	print,
	subscribe,
} from 'graphql';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── fixture supergraph: accounts owns User.name, reviews owns the rest ──────

const JOIN = /* GraphQL */ `
	directive @join__enumValue(graph: join__Graph!) repeatable on ENUM_VALUE
	directive @join__field(graph: join__Graph, requires: join__FieldSet, provides: join__FieldSet, type: String, external: Boolean, override: String, usedOverridden: Boolean) repeatable on FIELD_DEFINITION | INPUT_FIELD_DEFINITION
	directive @join__graph(name: String!, url: String!) on ENUM_VALUE
	directive @join__implements(graph: join__Graph!, interface: String!) repeatable on OBJECT | INTERFACE
	directive @join__type(graph: join__Graph!, key: join__FieldSet, extension: Boolean! = false, resolvable: Boolean! = true, isInterfaceObject: Boolean! = false) repeatable on OBJECT | INTERFACE | UNION | ENUM | INPUT_OBJECT | SCALAR
	directive @join__unionMember(graph: join__Graph!, member: String!) repeatable on UNION
	directive @link(url: String, as: String, for: link__Purpose, import: [link__Import]) repeatable on SCHEMA
	scalar join__FieldSet
	scalar link__Import
	enum link__Purpose { SECURITY EXECUTION }
	enum join__Graph {
		ACCOUNTS @join__graph(name: "accounts", url: "http://accounts.local/graphql")
		REVIEWS @join__graph(name: "reviews", url: "http://reviews.local/graphql")
	}
`;

/** `extraQuery` lets a second generation differ from the first by one field. */
const supergraphSdl = (extraQuery = '') => /* GraphQL */ `
	schema
		@link(url: "https://specs.apollo.dev/link/v1.0")
		@link(url: "https://specs.apollo.dev/join/v0.3", for: EXECUTION) {
		query: Query
		mutation: Mutation
		subscription: Subscription
	}
	${JOIN}
	type Query @join__type(graph: ACCOUNTS) @join__type(graph: REVIEWS) {
		me: User @join__field(graph: ACCOUNTS)
		never: String @join__field(graph: ACCOUNTS)
		topReview: Review @join__field(graph: REVIEWS)
		${extraQuery}
	}
	type Mutation @join__type(graph: ACCOUNTS) {
		rename(id: ID!, name: String!): User @join__field(graph: ACCOUNTS)
	}
	type Subscription @join__type(graph: REVIEWS) {
		reviewAdded: Review @join__field(graph: REVIEWS)
		reviewFeed: Review @join__field(graph: REVIEWS)
	}
	type User @join__type(graph: ACCOUNTS, key: "id") @join__type(graph: REVIEWS, key: "id") {
		id: ID!
		name: String @join__field(graph: ACCOUNTS)
		reviews: [Review!]! @join__field(graph: REVIEWS)
	}
	type Review @join__type(graph: REVIEWS) {
		id: ID!
		body: String
		author: User
	}
`;

// ── fake subgraphs: real schemas, run in process by a fake executor ─────────

type Ref = { __typename: string; id: string };
const names: Record<string, string> = { '1': 'Ada' };
const feed = createPubSub<{ review: [payload: { id: string }] }>();
/** Knobs a test turns: a gate the accounts entity fetch waits on. */
const knobs: { accountsGate?: Promise<void> | undefined } = {};

const accounts = createSchema()({
	incremental: false,
	typeDefs: /* GraphQL */ `
		scalar _Any
		union _Entity = User
		type Query {
			me: User
			never: String
			version: String
			_entities(representations: [_Any!]!): [_Entity]!
		}
		type Mutation { rename(id: ID!, name: String!): User }
		type User { id: ID! name: String }
	`,
	resolvers: {
		Query: {
			me: () => ({ id: '1' }),
			version: () => 'two',
			// Settles only when the operation is aborted.
			never: (_: unknown, __: unknown, ctx: unknown) =>
				new Promise((_resolve, reject) =>
					(ctx as { signal?: AbortSignal }).signal?.addEventListener(
						'abort',
						() => reject(new Error('aborted')),
					),
				),
			_entities: async (_: unknown, args: { representations: Ref[] }) => {
				await knobs.accountsGate;
				return args.representations;
			},
		},
		Mutation: {
			rename: (_: unknown, args: { id: string; name: string }) => {
				names[args.id] = args.name;
				return { id: args.id };
			},
		},
		User: { name: (user: Ref) => names[user.id] },
	},
});

const review = (id: string) => ({
	id,
	body: `review ${id}`,
	author: { id: '1' },
});

const reviews = createSchema()({
	incremental: false,
	typeDefs: /* GraphQL */ `
		scalar _Any
		union _Entity = User
		type Query {
			topReview: Review
			_entities(representations: [_Any!]!): [_Entity]!
		}
		type Subscription { reviewAdded: Review reviewFeed: Review }
		type User { id: ID! reviews: [Review!]! }
		type Review { id: ID! body: String author: User }
	`,
	resolvers: {
		Query: {
			topReview: () => review('r1'),
			_entities: (_: unknown, args: { representations: Ref[] }) =>
				args.representations,
		},
		Subscription: {
			// Two events, then the stream ends.
			reviewAdded: {
				subscribe: async function* () {
					yield review('r1');
					yield review('r2');
				},
				resolve: (payload: unknown) => payload,
			},
			// Open until its consumer leaves.
			reviewFeed: {
				subscribe: () => feed.subscribe('review'),
				resolve: (payload: { id: string }) => review(payload.id),
			},
		},
		User: { reviews: () => [review('r1')] },
	},
});

interface SubgraphCall {
	subgraph: string;
	operation: string;
	document: string;
	variables: Record<string, unknown> | undefined;
	signal: AbortSignal | undefined;
}

/** What graphql-tools hands an executor, as far as the spike reads it. */
interface SubgraphRequest {
	document: DocumentNode;
	variables?: Record<string, unknown>;
	signal?: AbortSignal;
	info?: GraphQLResolveInfo & { signal?: AbortSignal };
}

type SignalOf = (request: SubgraphRequest) => AbortSignal | undefined;

/** The convention of `@graphql-tools/executor-http` 3.6.2 (its line 619). */
const upstreamSignal: SignalOf = (request) =>
	request.signal || request.info?.signal;

/** graphql 17's own channel: the gateway operation's `abortSignal`. */
const graphql17Signal: SignalOf = (request) =>
	request.signal ?? request.info?.getAbortSignal?.();

const subgraphSchemas: Record<string, GraphQLSchema> = { accounts, reviews };

function fakeExecutor(name: string, calls: SubgraphCall[], signalOf: SignalOf) {
	const schema = subgraphSchemas[name];
	if (!schema) throw new Error(`No fake subgraph named ${name}`);
	return (request: SubgraphRequest) => {
		const signal = signalOf(request);
		const operation = getOperationAST(request.document)?.operation ?? 'query';
		calls.push({
			subgraph: name,
			operation,
			document: print(request.document),
			variables: request.variables,
			signal,
		});
		const args = {
			schema,
			document: request.document,
			variableValues: request.variables,
			contextValue: { signal },
			abortSignal: signal,
		};
		return operation === 'subscription' ? subscribe(args) : execute(args);
	};
}

/** `@defer` and `@stream` on a schema that lacks them: a stitched schema does. */
function withIncremental(schema: GraphQLSchema): GraphQLSchema {
	const config = schema.toConfig();
	return new GraphQLSchema({
		...config,
		directives: [
			...config.directives.filter(
				(directive) =>
					directive.name !== 'defer' && directive.name !== 'stream',
			),
			GraphQLDeferDirective,
			GraphQLStreamDirective,
		],
	});
}

interface PlanStep {
	typeName: string;
	source: string;
	targets: string[];
}

interface Gateway {
	graxia: Graxia;
	calls: SubgraphCall[];
	plans: PlanStep[];
}

const gateways: Graxia[] = [];

function gateway(options: { sdl?: string; signalOf?: SignalOf } = {}): Gateway {
	const calls: SubgraphCall[] = [];
	const plans: PlanStep[] = [];
	// A subschema is named after its join__Graph enum value (ACCOUNTS), not
	// after the name in @join__graph: the spike lowercases it.
	const stitched = getStitchedSchemaFromSupergraphSdl({
		supergraphSdl: options.sdl ?? supergraphSdl(),
		batch: true,
		onSubschemaConfig(config) {
			config.executor = fakeExecutor(
				config.name.toLowerCase(),
				calls,
				options.signalOf ?? graphql17Signal,
			) as typeof config.executor;
		},
		// R8: the per-type plan builders are reachable from the stitched schema.
		onStitchedSchema(schema) {
			const info = schema.extensions['stitchingInfo'] as {
				mergedTypes: Record<
					string,
					{ delegationPlanBuilder: (...args: any[]) => Map<any, unknown>[] }
				>;
			};
			for (const [typeName, merged] of Object.entries(info.mergedTypes)) {
				const build = merged.delegationPlanBuilder;
				merged.delegationPlanBuilder = (...args) => {
					const plan = build(...args);
					for (const step of plan)
						plans.push({
							typeName,
							source: String(args[1].name).toLowerCase(),
							targets: [...step.keys()].map((subschema) =>
								String(subschema.name).toLowerCase(),
							),
						});
					return plan;
				};
			}
		},
	});
	const graxia = createGraxia({
		schema: withIncremental(stitched),
		onUnexpected: false,
		maskErrors: false,
	});
	gateways.push(graxia);
	return { graxia, calls, plans };
}

afterEach(async () => {
	knobs.accountsGate = undefined;
	names['1'] = 'Ada';
	for (const graxia of gateways.splice(0))
		await graxia.dispose({ timeout: 200 });
});

const post = (query: string, init: RequestInit & { accept?: string } = {}) =>
	new Request('http://gateway.local/graphql', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: init.accept ?? 'application/json',
		},
		body: JSON.stringify({ query }),
		signal: init.signal ?? null,
	});

async function run(gw: Gateway, query: string): Promise<any> {
	const response = await gw.graxia.fetch(post(query));
	return response.json();
}

/** The `next` payloads of a server-sent event stream, one by one. */
async function* events(response: Response): AsyncGenerator<any> {
	if (!response.body) throw new Error('no body');
	const decoder = new TextDecoder();
	let buffer = '';
	for await (const chunk of response.body) {
		buffer += decoder.decode(chunk, { stream: true });
		for (;;) {
			const end = buffer.indexOf('\n\n');
			if (end === -1) break;
			const block = buffer.slice(0, end);
			buffer = buffer.slice(end + 2);
			if (!block.startsWith('event: next')) continue;
			yield JSON.parse(block.slice(block.indexOf('data:') + 5));
		}
	}
}

const SSE = 'text/event-stream';

// ── R7: graphql-tools' stitched schema executed by graxia on graphql 17 ─────

describe('a supergraph stitched by @graphql-tools/federation, executed by graxia', () => {
	test('a query hops from accounts to reviews through an entity fetch', async () => {
		const gw = gateway();
		const body = await run(gw, '{ me { id name reviews { body } } }');
		expect(body).toEqual({
			data: { me: { id: '1', name: 'Ada', reviews: [{ body: 'review r1' }] } },
		});
		expect(gw.calls.map((call) => call.subgraph)).toEqual([
			'accounts',
			'reviews',
		]);
		expect(gw.calls[1]?.document).toContain('_entities');
		expect(gw.calls[1]?.variables).toEqual({
			representations: [{ __typename: 'User', id: '1' }],
		});
	});

	test('a mutation runs in its subgraph, then its entity hop', async () => {
		const gw = gateway();
		const body = await run(
			gw,
			'mutation { rename(id: "1", name: "Grace") { name reviews { id } } }',
		);
		expect(body).toEqual({
			data: { rename: { name: 'Grace', reviews: [{ id: 'r1' }] } },
		});
		expect(gw.calls.map((call) => [call.subgraph, call.operation])).toEqual([
			['accounts', 'mutation'],
			['reviews', 'query'],
		]);
	});

	test('a subscription resolves a field of another subgraph on each event', async () => {
		const gw = gateway();
		const response = await gw.graxia.fetch(
			post('subscription { reviewAdded { id author { name } } }', {
				accept: SSE,
			}),
		);
		expect(response.headers.get('content-type')).toContain(SSE);
		const received = await Array.fromAsync(events(response));
		expect(received).toEqual([
			{ data: { reviewAdded: { id: 'r1', author: { name: 'Ada' } } } },
			{ data: { reviewAdded: { id: 'r2', author: { name: 'Ada' } } } },
		]);
		expect(gw.calls.map((call) => [call.subgraph, call.operation])).toEqual([
			['reviews', 'subscription'],
			['accounts', 'query'],
			['accounts', 'query'],
		]);
	});
});

describe('@defer across an entity boundary', () => {
	const DEFERRED = '{ topReview { id author { id ... @defer { name } } } }';

	test('the deferred field of the other subgraph arrives as an incremental payload', async () => {
		const gw = gateway();
		const response = await gw.graxia.fetch(post(DEFERRED, { accept: SSE }));
		const payloads = await Array.fromAsync(events(response));
		expect(payloads[0]).toEqual({
			data: { topReview: { id: 'r1', author: { id: '1' } } },
			pending: [{ id: '0', path: ['topReview', 'author'] }],
			hasNext: true,
		});
		expect(payloads.flatMap((payload) => payload.incremental ?? [])).toEqual([
			{ id: '0', data: { name: 'Ada' } },
		]);
		expect(payloads.at(-1)).toMatchObject({
			completed: [{ id: '0' }],
			hasNext: false,
		});
	});

	// The deferral is real: graphql 17 does not call the deferred field's
	// resolver before the initial payload, and stitching fetches a merged type's
	// missing fields only when one of them is resolved.
	test('the initial payload does not wait for the deferred entity fetch', async () => {
		const gw = gateway();
		const gate = Promise.withResolvers<void>();
		knobs.accountsGate = gate.promise;
		try {
			const response = await gw.graxia.fetch(post(DEFERRED, { accept: SSE }));
			const stream = events(response);
			const first = await Promise.race([
				stream.next(),
				sleep(300).then(() => 'still waiting' as const),
			]);
			if (first === 'still waiting')
				throw new Error('The initial payload waited.');
			expect(first.value).toMatchObject({
				data: { topReview: { id: 'r1', author: { id: '1' } } },
				hasNext: true,
			});
			// Only reviews was called so far; accounts is held at the gate or not called yet.
			expect(
				gw.calls.filter((call) => call.subgraph === 'reviews'),
			).toHaveLength(1);
			gate.resolve();
			const rest = await Array.fromAsync(stream);
			expect(rest.flatMap((payload) => payload.incremental ?? [])).toEqual([
				{ id: '0', data: { name: 'Ada' } },
			]);
		} finally {
			gate.resolve();
		}
	});
});

describe('abort propagation', () => {
	async function abortMidFlight(signalOf: SignalOf) {
		const gw = gateway({ signalOf });
		const client = new AbortController();
		const pending = gw.graxia
			.fetch(post('{ never }', { signal: client.signal }))
			.then((response) => response.json())
			.catch((error: unknown) => error);
		while (gw.calls.length === 0) await sleep(5);
		client.abort();
		await Promise.race([pending, sleep(300)]);
		return gw.calls[0]?.signal;
	}

	test('reaches the subgraph call through graphql 17 info.getAbortSignal()', async () => {
		const signal = await abortMidFlight(graphql17Signal);
		expect(signal?.aborted).toBe(true);
	});

	// `@graphql-tools/executor-http` 3.6.2 reads `request.signal ||
	// request.info?.signal`: delegation sets neither under graphql-js 17, whose
	// resolvers read `info.getAbortSignal()`. Harmless to the router, which
	// replaces every subgraph executor with its own; upstream's HTTP executor
	// would leave subgraph calls running after the client left.
	test.failing('reaches the subgraph call through the upstream executor convention', async () => {
		const signal = await abortMidFlight(upstreamSignal);
		expect(signal?.aborted).toBe(true);
	});
});

// ── R8: no whole-operation plan, but each plan step can be observed ─────────

describe('delegationPlanBuilder, wrapped from onStitchedSchema', () => {
	test('sees each entity step, with its source and target subgraphs', async () => {
		const gw = gateway();
		await run(gw, '{ me { name reviews { body } } }');
		expect(gw.plans).toEqual([
			{ typeName: 'User', source: 'accounts', targets: ['reviews'] },
		]);
	});

	test('does not see a root fetch: that one is only visible to the executor', async () => {
		const gw = gateway();
		await run(gw, '{ me { name } }');
		expect(gw.plans).toEqual([]);
		expect(gw.calls.map((call) => call.subgraph)).toEqual(['accounts']);
	});
});

// ── open unknown: the federation gateway audit, served on Bun ───────────────

// A run of all 41 suites (GRAXIA_AUDIT_SUITES) passes 38. Two
// (corrupted-supergraph-node-id, non-resolvable-interface-object) expect
// `data: null` on an error marked CRITICAL_ERROR, a rule of
// @graphql-tools/executor that graphql-js's execute does not have: the router
// applies it. partial-union-complex fails with upstream's executor too.
const AUDIT_SUITES = process.env['GRAXIA_AUDIT_SUITES']?.split(',') ?? [
	'simple-entity-call',
	'mutations',
	'requires-with-fragments',
	'simple-interface-object',
	'simple-override',
];

interface AuditCase {
	query: string;
	expected: { data?: unknown; errors?: boolean };
}

describe('@graphql-hive/federation-gateway-audit, served by serve() on Bun', () => {
	let audit: { close: VoidFunction } | undefined;
	let origin = '';

	/** One audit server for the block, started by the first suite. */
	async function started(): Promise<string> {
		if (audit) return origin;
		const probe = Bun.serve({ port: 0, fetch: () => new Response() });
		const port = probe.port as number;
		await probe.stop(true);
		audit = await serveAudit(port);
		origin = `http://localhost:${port}`;
		return origin;
	}

	afterAll(() => audit?.close());

	test.each(AUDIT_SUITES)(
		'%s',
		async (id) => {
			const base = await started();
			const sdl = await (await fetch(`${base}/${id}/supergraph`)).text();
			const cases = (await (
				await fetch(`${base}/${id}/tests`)
			).json()) as AuditCase[];
			expect(cases.length).toBeGreaterThan(0);
			// Upstream's own HTTP executor here: the audit's subgraphs are real servers.
			const graxia = createGraxia({
				schema: getStitchedSchemaFromSupergraphSdl({
					supergraphSdl: sdl,
					batch: true,
				}),
				onUnexpected: false,
				maskErrors: false,
				introspection: true,
			});
			gateways.push(graxia);
			const failures: unknown[] = [];
			for (const { query, expected } of cases) {
				const body = (await (await graxia.fetch(post(query))).json()) as {
					data?: unknown;
					errors?: unknown[];
				};
				// The audit's own comparison (its dist/test.js).
				const optional = typeof expected.errors !== 'boolean';
				const received = {
					data: body.data ?? null,
					errors: optional ? null : (body.errors?.length ?? 0) > 0,
				};
				const wanted = {
					data: expected.data ?? null,
					errors: optional ? null : (expected.errors ?? false),
				};
				if (!Bun.deepEquals(received, wanted, true))
					failures.push({ query, wanted, received, errors: body.errors });
			}
			expect(failures).toEqual([]);
		},
		30_000,
	);
});

// ── open unknown: `extend schema @link` through graphql 17's buildASTSchema ──

describe('extend schema @link through buildASTSchema', () => {
	const SUBGRAPH = /* GraphQL */ `
		extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@shareable"])
		type Query { me: User }
		type User @key(fields: "id") { id: ID! name: String @shareable }
	`;
	const DEFINITIONS = /* GraphQL */ `
		directive @link(url: String, as: String, for: link__Purpose, import: [link__Import]) repeatable on SCHEMA
		directive @key(fields: federation__FieldSet!, resolvable: Boolean = true) repeatable on OBJECT | INTERFACE
		directive @shareable repeatable on OBJECT | FIELD_DEFINITION
		scalar federation__FieldSet
		scalar link__Import
		enum link__Purpose { SECURITY EXECUTION }
	`;

	test('refuses the document while the federation directives are not defined', () => {
		expect(() => buildASTSchema(parse(SUBGRAPH))).toThrow(
			'Unknown directive "@link"',
		);
	});

	test('accepts it once they are appended, and keeps every application', () => {
		const schema = buildASTSchema(parse(SUBGRAPH + DEFINITIONS));
		expect(
			schema.extensionASTNodes.flatMap((node) =>
				(node.directives ?? []).map((directive) => print(directive)),
			),
		).toEqual([
			'@link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@shareable"])',
		]);
		const user = schema.getType('User');
		expect(user?.astNode?.directives?.map((d) => print(d))).toEqual([
			'@key(fields: "id")',
		]);
	});

	test('goes through core createSchema the same way', () => {
		const schema = createSchema()({
			typeDefs: SUBGRAPH + DEFINITIONS,
			resolvers: { Query: { me: () => ({ id: '1' }) } },
		});
		expect(schema.extensionASTNodes).toHaveLength(1);
	});
});

// ── open unknown: what codegen 7 emits for `federation: true` ───────────────

describe("codegen's typescript-resolvers 7 with federation: true", () => {
	test('types __resolveReference from the @key fields', async () => {
		const output = await codegen({
			filename: 'resolvers.ts',
			schema: parse(/* GraphQL */ `
				type Query { me: User }
				type User @key(fields: "id") @key(fields: "sku region") {
					id: ID!
					sku: String!
					region: String!
					name: String
				}
			`),
			documents: [],
			config: { federation: true },
			plugins: [{ typescript: {} }, { resolvers: {} }],
			pluginMap: { typescript: typescriptPlugin, resolvers: resolversPlugin },
		});
		if (process.env['GRAXIA_SPIKE_PRINT']) console.log(output);
		expect(output).toContain('__resolveReference');
		// The reference is `{ __typename }` and one pick per `@key`.
		expect(output).toContain(
			`GraphQLRecursivePick<FederationTypes['User'], {"id":true}>`,
		);
		expect(output).toContain(
			`GraphQLRecursivePick<FederationTypes['User'], {"sku":true,"region":true}>`,
		);
		expect(output).toContain(
			"__resolveReference?: ReferenceResolver<Maybe<ResolversTypes['User']> | FederationReferenceType, FederationReferenceType, ContextType>;",
		);
		// No batched variant is emitted: `__resolveReferences` is the router's own typing.
		expect(output).not.toContain('__resolveReferences');
	});
});

// ── R9: one stable websocket handler over two generations ───────────────────

const GENERATION = Symbol('graxia.router.generation');
type Tagged = { [GENERATION]?: Graxia };

function rawSocket(url: string) {
	const socket = new WebSocket(url, 'graphql-transport-ws');
	const queue: any[] = [];
	const waiting: ((value: any) => void)[] = [];
	const closed = new Promise<number>((resolve) =>
		socket.addEventListener('close', (event) => resolve(event.code)),
	);
	const opened = new Promise<void>((resolve) =>
		socket.addEventListener('open', () => resolve()),
	);
	socket.addEventListener('message', (event) => {
		const message = JSON.parse(String(event.data));
		const waiter = waiting.shift();
		if (waiter) waiter(message);
		else queue.push(message);
	});
	const next = (): Promise<any> =>
		queue.length > 0
			? Promise.resolve(queue.shift())
			: new Promise((resolve) => waiting.push(resolve));
	const send = async (message: unknown) => {
		await opened;
		socket.send(JSON.stringify(message));
	};
	return {
		socket,
		closed,
		next,
		async init() {
			await send({ type: 'connection_init' });
			return next();
		},
		subscribe: (id: string, query: string) =>
			send({ id, type: 'subscribe', payload: { query } }),
	};
}

describe('socket dispatch across two generations', () => {
	test('each socket stays on the generation that upgraded it, and the old one drains with 1001', async () => {
		const first = gateway().graxia as Graxia<Tagged>;
		const second = gateway({
			sdl: supergraphSdl('version: String @join__field(graph: ACCOUNTS)'),
		}).graxia as Graxia<Tagged>;
		let current = first;
		const of = (ws: Bun.ServerWebSocket<GraxiaSocketData>) =>
			(ws.data.serverContext as Tagged)[GENERATION] as Graxia<Tagged>;
		const server = Bun.serve<GraxiaSocketData>({
			port: 0,
			fetch(request, self) {
				const generation = current;
				const tagged = { [GENERATION]: generation };
				return generation.isUpgrade(request)
					? (generation.upgrade(request, self, tagged) as Promise<Response>)
					: generation.fetch(request, tagged);
			},
			// The stable handler: every event goes to the socket's own generation.
			websocket: {
				open: (ws) => of(ws).websocket.open?.(ws),
				message: (ws, message) => of(ws).websocket.message?.(ws, message),
				drain: (ws) => of(ws).websocket.drain?.(ws),
				close: (ws, code, reason) => of(ws).websocket.close?.(ws, code, reason),
			},
		});
		const url = `ws://localhost:${server.port}/graphql`;
		try {
			const old = rawSocket(url);
			expect((await old.init()).type).toBe('connection_ack');
			await old.subscribe('feed', 'subscription { reviewFeed { id } }');
			await sleep(50);

			current = second; // the swap

			const fresh = rawSocket(url);
			expect((await fresh.init()).type).toBe('connection_ack');
			await fresh.subscribe('v', '{ version }');
			expect(await fresh.next()).toEqual({
				id: 'v',
				type: 'next',
				payload: { data: { version: 'two' } },
			});
			expect(await fresh.next()).toEqual({ id: 'v', type: 'complete' });

			// The old socket still validates against the first supergraph…
			await old.subscribe('v', '{ version }');
			const refused = await old.next();
			expect(refused.type).toBe('error');
			expect(JSON.stringify(refused.payload)).toContain('version');
			// …and its subscription still delivers after the swap.
			feed.publish('review', { id: 'r9' });
			expect(await old.next()).toEqual({
				id: 'feed',
				type: 'next',
				payload: { data: { reviewFeed: { id: 'r9' } } },
			});

			await first.dispose({ timeout: 100 });
			expect(await old.closed).toBe(1001);
			expect(fresh.socket.readyState).toBe(WebSocket.OPEN);
			await fresh.subscribe('again', '{ me { name } }');
			expect((await fresh.next()).payload).toEqual({
				data: { me: { name: 'Ada' } },
			});
			fresh.socket.close();
		} finally {
			await server.stop(true);
		}
	});
});
