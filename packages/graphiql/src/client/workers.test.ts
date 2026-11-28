import { afterEach, describe, expect, test } from 'bun:test';
import { installWorkers } from './workers';

const names = {
	editor: 'worker-editor-1.js',
	json: 'worker-json-2.js',
	graphql: 'worker-graphql-3.js',
};

const scope = globalThis as unknown as {
	Worker?: unknown;
	MonacoEnvironment?: { getWorker(id: string, label: string): unknown };
};
const original = scope.Worker;
afterEach(() => {
	scope.Worker = original;
	delete scope.MonacoEnvironment;
});

function stubWorker(): { url: string; options: unknown }[] {
	const started: { url: string; options: unknown }[] = [];
	scope.Worker = class {
		constructor(url: string, options: unknown) {
			started.push({ url, options });
		}
	};
	return started;
}

describe('installWorkers', () => {
	test.each([
		['json', names.json],
		['graphql', names.graphql],
		['editorWorkerService', names.editor],
		['anything-else', names.editor],
	])('label %p starts %p as a same-origin module worker', (label, file) => {
		const started = stubWorker();
		installWorkers(names);
		scope.MonacoEnvironment?.getWorker('1', label);
		expect(started).toEqual([
			{
				url: `?graphiql-asset=${encodeURIComponent(file)}`,
				options: { type: 'module' },
			},
		]);
	});
});
