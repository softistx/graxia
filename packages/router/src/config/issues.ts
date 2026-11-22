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

/** Where a refused value may be a secret: the keys, any `secret`, a subgraph's or the supergraph's headers. */
function isSensitive(path: readonly PropertyKey[]): boolean {
	return path.some(
		(part, index) =>
			part === 'keys' ||
			part === 'secret' ||
			(part === 'headers' && (path[0] === 'subgraphs' || index === 1)),
	);
}

/** One line per issue: its path, then what it says. A message that stands alone (a key missing) has no path. */
export function formatIssues(issues: readonly z.core.$ZodIssue[]): string[] {
	return issues.map((issue) => {
		const where = pathOf(issue.path);
		const message = isSensitive(issue.path)
			? issue.message.replace(/; got [\s\S]*\.$/, '; got <redacted>.')
			: issue.message;
		return where === '' ? message : `${where} ${message}`;
	});
}
