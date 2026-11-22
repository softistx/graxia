import { describe, expect, test } from 'bun:test';
import { CLEAR, dismiss, locationOf, reduceOverlay } from './events';

const ERROR = {
	code: 'INVALID_FIELD_SHARING',
	message: 'Field "a" is not shareable',
	fix: 'Add @shareable',
	subgraph: 'users',
	file: 'users.graphql',
	line: 4,
	column: 2,
};
const FAILED = JSON.stringify({ type: 'error', errors: [ERROR], text: 't' });

describe('reduceOverlay', () => {
	test('an error event shows its errors', () => {
		const state = reduceOverlay(CLEAR, 'error', FAILED);
		expect(state.errors).toEqual([ERROR]);
		expect(state.dismissed).toBe(false);
	});

	test('a status with errors shows them (a page opened after the failure)', () => {
		const status = JSON.stringify({
			state: 'error',
			errors: [ERROR],
			text: 't',
		});
		expect(reduceOverlay(CLEAR, 'status', status).errors).toHaveLength(1);
	});

	test('a healthy status, reloaded and recovered clear it', () => {
		const shown = reduceOverlay(CLEAR, 'error', FAILED);
		expect(reduceOverlay(shown, 'status', '{"state":"ok","id":"x"}')).toEqual(
			CLEAR,
		);
		expect(reduceOverlay(shown, 'reloaded', '{"id":"x"}')).toEqual(CLEAR);
		expect(reduceOverlay(shown, 'recovered', '{"id":"x"}')).toEqual(CLEAR);
	});

	test('dismiss hides the errors until the next error event', () => {
		const hidden = dismiss(reduceOverlay(CLEAR, 'error', FAILED));
		expect(hidden.dismissed).toBe(true);
		expect(reduceOverlay(hidden, 'error', FAILED).dismissed).toBe(false);
	});

	test('an unreadable payload leaves the state', () => {
		const shown = reduceOverlay(CLEAR, 'error', FAILED);
		expect(reduceOverlay(shown, 'error', 'not json')).toBe(shown);
		expect(reduceOverlay(shown, 'error', '{"errors":[{"code":1}]}')).toBe(
			shown,
		);
		expect(reduceOverlay(shown, 'error', '{"errors":[]}')).toBe(shown);
		expect(reduceOverlay(shown, 'other', '{}')).toBe(shown);
	});
});

describe('locationOf', () => {
	const { column: _column, ...withoutColumn } = ERROR;
	test('names file, line and column, or the subgraph', () => {
		expect(locationOf(ERROR)).toBe('users.graphql:4:2');
		expect(locationOf(withoutColumn)).toBe('users.graphql:4');
		expect(
			locationOf({ code: 'c', message: 'm', fix: 'f', subgraph: 's' }),
		).toBe('s');
		expect(locationOf({ code: 'c', message: 'm', fix: 'f' })).toBeUndefined();
	});
});
