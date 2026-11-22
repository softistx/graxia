import type { SubgraphAuthOptions } from './options';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

assertType<
	Equal<SubgraphAuthOptions['maxConnectionAgeSeconds'], number | undefined>
>();

// @ts-expect-error a number of seconds, not a string
const _text: SubgraphAuthOptions['maxConnectionAgeSeconds'] = '300';
