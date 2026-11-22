import type { z } from 'zod';

/** `subgraphs.products.url`, `plugins[1]`: where an issue is, as a config file reads it. */
export function pathOf(path: readonly PropertyKey[]): string {
	let text = '';
	for (const part of path) {
		if (typeof part === 'number') text += `[${part}]`;
		else text += `${text === '' ? '' : '.'}${String(part)}`;
	}
	return text;
}

/** One line per issue: its path, then what it says. A message that stands alone (a key missing) has no path. */
export function formatIssues(issues: readonly z.core.$ZodIssue[]): string[] {
	return issues.map((issue) => {
		const where = pathOf(issue.path);
		return where === '' ? issue.message : `${where} ${issue.message}`;
	});
}
