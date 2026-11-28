import { createGraxia, definePlugin } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { GraphQLError } from 'graphql';
import {
	defaultKnobs,
	initialState,
	type Knobs,
	USERS,
	usersSchema,
} from './subgraphs.test-util';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])';

/** The subgraph that owns the subscriptions: `User` is only a reference to the users subgraph. */
export const FEED = `${LINK}
type Query {
	feedPing: String
}
type Subscription {
	userJoined: User!
	ticks: Int!
}
type User @key(fields: "id", resolvable: false) {
	id: ID!
}`;

/** The key both sides of a signed test share (the secret is 32 bytes or more). */
export const KEY = {
	kid: 'k1',
	secret: 'a-test-secret-of-at-least-32-bytes!!',
};

type Item =
	| { kind: 'user'; id: string }
	| { kind: 'end' }
	| { kind: 'fail'; message: string };

/** What one running feed did, for a test to read. */
export interface Feed {
	readonly url: string;
	/** `open` and `closed`, per subscription, in order. */
	readonly log: string[];
	/** The headers of every HTTP request and upgrade the feed received. */
	readonly headers: Headers[];
	/** The `connection_init` payloads the feed received. */
	readonly params: unknown[];
	/** How many `userJoined` subscriptions are open. */
	open(): number;
	/** Sends a user to every open `userJoined` subscription. */
	push(id: string): void;
	/** Completes every open subscription. */
	end(): void;
	/** Fails every open subscription with `message`. */
	fail(message: string): void;
	reset(): void;
	stop(): Promise<void>;
}

/** One subscription's source: `return()` ends a pending `next()` at once, as a client leaving does. */
function channel(log: string[], onClose: () => void) {
	const queue: Item[] = [];
	let waiting:
		| {
				resolve: (step: IteratorResult<unknown>) => void;
				reject: (error: Error) => void;
		  }
		| undefined;
	let closed = false;
	const finish = () => {
		if (closed) return;
		closed = true;
		log.push('closed');
		onClose();
	};
	const deliver = (item: Item) => {
		const waiter = waiting;
		waiting = undefined;
		if (!waiter) return false;
		if (item.kind === 'end') {
			finish();
			waiter.resolve({ done: true, value: undefined });
		} else if (item.kind === 'fail') {
			finish();
			waiter.reject(new GraphQLError(item.message));
		} else
			waiter.resolve({ done: false, value: { userJoined: { id: item.id } } });
		return true;
	};
	const iterator = {
		next(): Promise<IteratorResult<unknown>> {
			if (closed) return Promise.resolve({ done: true, value: undefined });
			return new Promise((resolve, reject) => {
				waiting = { resolve, reject };
				const item = queue.shift();
				if (item) deliver(item);
			});
		},
		async return(): Promise<IteratorResult<unknown>> {
			if (!closed) {
				finish();
				waiting?.resolve({ done: true, value: undefined });
			}
			return { done: true, value: undefined };
		},
		[Symbol.asyncIterator]() {
			return iterator;
		},
	};
	return {
		iterator,
		send(item: Item) {
			if (!deliver(item)) queue.push(item);
		},
	};
}

/** The feed's schema: `userJoined` over a channel, `ticks` counting 1 to 3. */
function feedSchema(log: string[], channels: Set<ReturnType<typeof channel>>) {
	return createSubgraphSchema()({
		typeDefs: FEED,
		resolvers: {
			Query: { feedPing: () => 'pong' },
			Subscription: {
				userJoined: {
					subscribe: () => {
						log.push('open');
						const made: ReturnType<typeof channel> = channel(log, () =>
							channels.delete(made),
						);
						channels.add(made);
						return made.iterator;
					},
				},
				ticks: {
					subscribe: async function* () {
						log.push('open');
						try {
							for (let n = 1; n <= 3; n++) yield { ticks: n };
						} finally {
							log.push('closed');
						}
					},
				},
			},
		},
	});
}

/** Starts a feed subgraph on a free port; `signed` makes it accept only the router's tokens. */
export function startFeed(
	signed = false,
	listen = true,
	maxConnectionAgeSeconds?: number,
	auth: { signedHeaders?: string[]; minTokenVersion?: 1 | 2 } = {},
): Feed & { readonly app: ReturnType<typeof createGraxia> } {
	const log: string[] = [];
	const headers: Headers[] = [];
	const params: unknown[] = [];
	const channels = new Set<ReturnType<typeof channel>>();
	const schema = feedSchema(log, channels);
	const record = definePlugin<unknown>()({
		name: 'record',
		onRequest({ request }) {
			headers.push(request.headers);
		},
	});
	const graxia = createGraxia({
		schema,
		onUnexpected: false,
		plugins: signed
			? [
					subgraphAuth({
						name: 'feed',
						keys: { current: KEY },
						maxConnectionAgeSeconds,
						...auth,
					}),
					record,
				]
			: [record],
		subscriptions: {
			ws: {
				onConnect: ({ connectionParams }) => {
					params.push(connectionParams);
				},
			},
		},
	});
	const server = listen
		? graxia.serve({ hostname: '127.0.0.1', port: 0 })
		: undefined;
	const each = (item: Item) => {
		for (const open of [...channels]) open.send(item);
	};
	return {
		app: graxia,
		url: `http://127.0.0.1:${server?.port ?? 0}/graphql`,
		log,
		headers,
		params,
		open: () => channels.size,
		push: (id) => each({ kind: 'user', id }),
		end: () => each({ kind: 'end' }),
		fail: (message) => each({ kind: 'fail', message }),
		reset() {
			channels.clear();
			log.length = 0;
			headers.length = 0;
			params.length = 0;
		},
		async stop() {
			await graxia.dispose({ timeout: 100 });
		},
	};
}

/** The users subgraph (`User.name` is resolved there) on a free port. */
export function startUsers(knobs: Knobs = defaultKnobs()) {
	const graxia = createGraxia({
		schema: usersSchema(initialState(), knobs, []),
		onUnexpected: false,
	});
	const server = graxia.serve({ hostname: '127.0.0.1', port: 0 });
	return {
		url: `http://127.0.0.1:${server.port}/graphql`,
		stop: () => graxia.dispose({ timeout: 100 }),
	};
}

/** The feed and users subgraphs, composed. */
export async function startStack(
	signed = false,
	maxConnectionAgeSeconds?: number,
) {
	const feed = startFeed(signed, true, maxConnectionAgeSeconds);
	const knobs = defaultKnobs();
	const users = startUsers(knobs);
	const composed = await composeSupergraph([
		{ name: 'feed', url: feed.url, typeDefs: FEED },
		{ name: 'users', url: users.url, typeDefs: USERS },
	]);
	if (!composed.ok) {
		await Promise.all([feed.stop(), users.stop()]);
		throw new Error(
			`The stack does not compose: ${composed.errors[0]?.message}`,
		);
	}
	return {
		feed,
		/** What a test turns on the users subgraph. */
		knobs,
		sdl: composed.supergraphSdl,
		stop: async () => {
			await Promise.all([feed.stop(), users.stop()]);
		},
	};
}
