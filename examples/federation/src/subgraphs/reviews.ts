import { createGraxia, createPubSub, filter, pipe } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';
import type { SigningKey } from './keys';
import { sdlOf } from './sdl';

interface Review {
	id: string;
	body: string;
	rating: number;
	authorId: string;
	productId: string;
}

type Ref = { id: string };

/** What a reference to `User` or `Product` carries: the `id` the other subgraph owns. */
const ref = (id: string) => ({ id });

/** The reviews subgraph. With `key`, it refuses every call the router did not sign. */
export async function createReviews(options: { key?: SigningKey } = {}) {
	const reviews: Review[] = [
		{
			id: 'r1',
			body: 'Great feel.',
			rating: 5,
			authorId: 'u1',
			productId: 'p1',
		},
		{
			id: 'r2',
			body: 'Too bright.',
			rating: 3,
			authorId: 'u2',
			productId: 'p2',
		},
	];
	const pubsub = createPubSub<{ reviewAdded: [payload: Review] }>();
	// `author` and `product` hold references: the router asks users and products for the rest.
	const out = (review: Review) => ({
		id: review.id,
		body: review.body,
		rating: review.rating,
		author: ref(review.authorId),
		product: ref(review.productId),
	});

	return createGraxia({
		schema: createSubgraphSchema()({
			typeDefs: await sdlOf('reviews'),
			resolvers: {
				Query: {
					latestReview: () => {
						const last = reviews.at(-1);
						return last ? out(last) : null;
					},
				},
				Mutation: {
					addReview: async (
						_root: unknown,
						args: {
							productId: string;
							authorId: string;
							body: string;
							rating: number;
						},
					) => {
						const review: Review = { id: `r${reviews.length + 1}`, ...args };
						reviews.push(review);
						await pubsub.publish('reviewAdded', review);
						return out(review);
					},
				},
				Subscription: {
					reviewAdded: {
						subscribe: (_root: unknown, args: { productId?: string | null }) =>
							pipe(
								pubsub.subscribe('reviewAdded'),
								filter(
									(review: Review) =>
										args.productId == null ||
										review.productId === args.productId,
								),
							),
						resolve: out,
					},
				},
				User: {
					__resolveReferences: (refs: readonly Ref[]) =>
						refs.map((r) => ref(r.id)),
					reviews: (user: Ref) =>
						reviews.filter((r) => r.authorId === user.id).map(out),
				},
				Product: {
					__resolveReferences: (refs: readonly Ref[]) =>
						refs.map((r) => ref(r.id)),
					reviews: (product: Ref) =>
						reviews.filter((r) => r.productId === product.id).map(out),
				},
			},
		}),
		plugins: options.key
			? [subgraphAuth({ name: 'reviews', keys: { current: options.key } })]
			: [],
	});
}
