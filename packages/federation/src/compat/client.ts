import { createProductsSubgraph } from './subgraph';

export type GraphQLRequest = {
	query: string;
	variables?: Record<string, unknown>;
	operationName?: string;
};

export type GraphQLAnswer<Data = Record<string, unknown>> = {
	data?: Data | null;
	errors?: readonly { message: string; path?: readonly unknown[] }[];
	extensions?: Record<string, unknown>;
};

type Subgraph = Pick<ReturnType<typeof createProductsSubgraph>, 'fetch'>;

/** The `_entities` query the suite and a router send, selecting `selection` on the entities. */
export function entitiesQuery(selection: string): string {
	return `query ($representations: [_Any!]!) {
		_entities(representations: $representations) { ${selection} }
	}`;
}

/**
 * The suite's `productsRequest`, in process: the same POST with the same
 * headers (`accept: application/json`), handed to the subgraph's `fetch`
 * instead of a port. Like the suite's client, it reads JSON only from a 2xx
 * answer whose content type is `application/json`.
 */
export function productsClient(subgraph: Subgraph = createProductsSubgraph()) {
	return async <Data = Record<string, unknown>>(
		request: GraphQLRequest,
		headers: Record<string, string> = {},
	): Promise<GraphQLAnswer<Data>> => {
		const response = await subgraph.fetch(
			new Request('http://localhost:4001/graphql', {
				method: 'POST',
				headers: {
					accept: 'application/json',
					'content-type': 'application/json',
					...headers,
				},
				body: JSON.stringify(request),
			}),
		);
		const type = response.headers.get('content-type') ?? '';
		if (!response.ok || !type.startsWith('application/json')) {
			throw new Error(
				`The products subgraph answered ${response.status} (${type}): ${await response.text()}`,
			);
		}
		return (await response.json()) as GraphQLAnswer<Data>;
	};
}

/** `_service { sdl }` as the subgraph serves it. */
export async function serviceSdl(request = productsClient()): Promise<string> {
	const answer = await request<{ _service: { sdl: string } }>({
		query: 'query { _service { sdl } }',
	});
	if (!answer.data) throw new Error('_service { sdl } answered no data');
	return answer.data._service.sdl;
}
