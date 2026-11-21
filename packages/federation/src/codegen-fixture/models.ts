/** What the fixture's resolvers return for `Product` (a mapper). */
export type ProductRow = {
	id: string;
	sku: string;
	package: string;
	name: string;
	ownerId: string;
};

/** What the fixture's resolvers return for `Review` (a mapper). */
export type ReviewRow = { id: string; body: string; authorId: string };

/** A user of another subgraph: its key, and `name` when the router sends it for `@requires`. */
export type UserRef = { id: string; name?: string };
