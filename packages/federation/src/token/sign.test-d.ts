import type { SubgraphKey } from './keys';
import type { SignSubgraphTokenOptions } from './sign';

const key: SubgraphKey = { kid: 'k', secret: 's'.repeat(32) };

// A v1 token: the body only.
const _v1: SignSubgraphTokenOptions = { name: 'a', key, body: '{}' };

// A v2 token names its headers and gives their values.
const _v2: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	body: '{}',
	coverHeaders: ['authorization'],
	headers: { authorization: 'Bearer a' },
};

// An empty list covers nothing, so it needs no headers.
const _none: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	body: '{}',
	coverHeaders: [],
};

// @ts-expect-error coverHeaders needs headers: their values are read there
const _missing: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	body: '{}',
	coverHeaders: ['authorization'],
};

// A WebSocket token binds to an operation, with coverHeaders.
const _bound: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	ws: true,
	coverHeaders: [],
	operation: { query: '{ a }' },
};

// @ts-expect-error an operation binds a WebSocket, not a body
const _opBody: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	body: '{}',
	coverHeaders: [],
	operation: { query: '{ a }' },
};

// @ts-expect-error an operation needs coverHeaders (an empty list is fine)
const _opNoCover: SignSubgraphTokenOptions = {
	name: 'a',
	key,
	ws: true,
	operation: { query: '{ a }' },
};

export { _bound, _missing, _none, _opBody, _opNoCover, _v1, _v2 };
