/** What a client reads when the router could not compose its subgraphs: nothing about the cause. */
export function notStarted(): Response {
	return Response.json(
		{
			errors: [
				{
					message: 'Unexpected error.',
					extensions: { code: 'INTERNAL_SERVER_ERROR' },
				},
			],
		},
		{ status: 500 },
	);
}

/**
 * What a request gets from a router disposed while it was composing: what a
 * disposed instance answers (core's `shuttingDown`, internal to core).
 */
export function shuttingDown(): Response {
	const body = JSON.stringify({
		errors: [
			{
				message: 'Server is shutting down.',
				extensions: {
					code: 'SHUTTING_DOWN',
					fix: 'Retry the request in a few seconds, once the server is back.',
				},
			},
		],
	});
	// No `x-request-id`: there is no instance to give the request one.
	return new Response(body, {
		status: 503,
		headers: {
			connection: 'close',
			'content-length': String(Buffer.byteLength(body)),
			'content-type': 'application/json; charset=utf-8',
		},
	});
}
