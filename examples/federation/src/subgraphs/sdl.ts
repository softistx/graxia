/** The SDL of a subgraph, read from its `.graphql` file beside this one. */
export const sdlOf = (name: 'users' | 'products' | 'reviews') =>
	Bun.file(new URL(`./${name}.graphql`, import.meta.url)).text();
