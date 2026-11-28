import { createRouter } from './index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

declare const supergraph: string;
const router = createRouter({ supergraph });

// a route with a parameter gives its handler `request.params`
router.serve({
	routes: {
		'/users/:id': (request) => {
			assertType<Equal<typeof request.params.id, string>>();
			return new Response(request.params.id);
		},
		'/mcp': { POST: (request) => new Response(request.url) },
		'/version': new Response('1'),
	},
});

// a parameter that the path does not have is refused
router.serve({
	routes: {
		'/users/:id': (request) => {
			// @ts-expect-error `name` is not a parameter of "/users/:id"
			return new Response(request.params.name);
		},
	},
});
