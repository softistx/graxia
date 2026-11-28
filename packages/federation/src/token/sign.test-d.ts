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

export { _missing, _none, _v1, _v2 };
