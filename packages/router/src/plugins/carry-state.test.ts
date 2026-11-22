import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { carryState, requireState, stateOf } from './state';

// The carried state itself is exercised through a router in state.test.ts.
describe('a context that does not carry the state of an operation', () => {
	test('stateOf is undefined', () => {
		expect(stateOf(undefined)).toBeUndefined();
		expect(stateOf('context')).toBeUndefined();
		expect(stateOf({})).toBeUndefined();
	});

	test('requireState says what lost it', () => {
		expect(() => requireState({})).toThrow(
			new GraxiaConfigError(
				'A subgraph call was made without the context of its operation, so the router cannot forward its headers or run its plugins. A plugin that replaces the execute function must pass on the contextValue it was given.',
			),
		);
	});

	test('the plugin that carries it is one of the router', () => {
		expect(carryState.name).toBe('router:state');
	});
});
