import { describe, expect, test } from 'bun:test';
import { npmHeaders } from './npm-auth';

describe('npmHeaders', () => {
	test('sends the token as a bearer when NPM_TOKEN is set', () => {
		expect(npmHeaders({ accept: 'x' }, { NPM_TOKEN: 't0k' })).toEqual({
			accept: 'x',
			authorization: 'Bearer t0k',
		});
	});

	test('prefers NPM_SOFTISTX_READ_TOKEN over NPM_TOKEN', () => {
		expect(
			npmHeaders({}, { NPM_SOFTISTX_READ_TOKEN: 'read', NPM_TOKEN: 'pub' }),
		).toEqual({ authorization: 'Bearer read' });
		expect(npmHeaders({}, { NPM_SOFTISTX_READ_TOKEN: 'read' })).toEqual({
			authorization: 'Bearer read',
		});
	});

	test('sends no authorization without NPM_TOKEN', () => {
		expect(npmHeaders({ accept: 'x' }, {})).toEqual({ accept: 'x' });
		expect(npmHeaders({}, { NPM_TOKEN: '' })).toEqual({});
	});
});
