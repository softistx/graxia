/**
 * The persisted operations the MCP server gives an agent as typed tools: each
 * document's description (the string before `query`) is the tool's.
 */
export const DOCUMENTS = {
	'product-reviews': `"""A product with its price and what people wrote about it."""
query ProductReviews($id: ID!) {
	product(id: $id) {
		id
		name
		price
		reviews { body rating author { name } }
	}
}`,
	catalogue: `"""Every product with its price."""
query Catalogue { products { id name price } }`,
} as const;
