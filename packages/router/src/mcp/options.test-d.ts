import { createRouter } from '../index';
import { type RouterMcp, routerMcp } from './index';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

declare const supergraph: string;
const router = createRouter({ supergraph });

// the options of createMcp, plus the three of the router
routerMcp(router, { name: 'shop' });
routerMcp(router, {
	name: 'shop',
	tags: true,
	drainMs: 1000,
	can: () => () => true,
	operations: { documents: { a: 'query A { a }' } },
});
routerMcp(router, { name: 'shop', tags: (tag) => `tag:${tag}` });
routerMcp(router, { name: 'shop', tags: (tag) => (tag ? undefined : 'x') });

// operations may be a function of the supergraph
routerMcp(router, {
	name: 'shop',
	operations: (supergraph) => ({
		documents: { [supergraph.id]: 'query A { a }' },
	}),
});

// @ts-expect-error tags is true or a function, not false
routerMcp(router, { name: 'shop', tags: false });
// @ts-expect-error a tag is mapped to a string or nothing
routerMcp(router, { name: 'shop', tags: (tag) => tag.length });
// @ts-expect-error drainMs is a number
routerMcp(router, { name: 'shop', drainMs: '30s' });
// @ts-expect-error name is required
routerMcp(router, {});

const mcp = routerMcp(router, { name: 'shop' });
assertType<Equal<typeof mcp, RouterMcp>>();
assertType<Equal<typeof mcp.ready, Promise<void>>>();
assertType<Equal<typeof mcp.supergraphId, string | undefined>>();
