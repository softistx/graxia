const FONT_FACE = /@font-face\{[^}]*\}/g;
const URL_SOURCE = /url\(\s*(["']?)([^)"']*)\1\s*\)/g;

function familyOf(rule: string): string {
	const match = /font-family:\s*([^;}]+)/.exec(rule);
	return (match?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
}

function sourcesOf(rule: string): { data: number; other: number } {
	let data = 0;
	let other = 0;
	for (const match of rule.matchAll(URL_SOURCE)) {
		if ((match[2] ?? '').startsWith('data:')) data++;
		else other++;
	}
	return { data, other };
}

/**
 * Drops each `@font-face` whose sources are not `data:` when another rule of
 * the same family has a `data:` source (the duplicate Monaco's codicon.css
 * leaves behind, with the build machine's path in it). Throws on any other
 * non-`data:` rule, on a rule that mixes both kinds of source, on a `url()`
 * left outside a `data:` or `#` reference, and when no `data:` codicon rule
 * remains.
 */
export function stripLocalFontRules(css: string): string {
	const rules = [...css.matchAll(FONT_FACE)].map((m) => m[0]);
	const inlined = new Set<string>();
	for (const rule of rules) {
		const { data, other } = sourcesOf(rule);
		if (data > 0 && other > 0) {
			throw new Error(
				`a @font-face of "${familyOf(rule)}" mixes data: and file sources`,
			);
		}
		if (data > 0) inlined.add(familyOf(rule));
	}
	const kept = css.replace(FONT_FACE, (rule) => {
		if (sourcesOf(rule).other === 0) return rule;
		const family = familyOf(rule);
		if (inlined.has(family)) return '';
		throw new Error(`a @font-face of "${family}" has no inlined copy`);
	});
	const left = /url\((?!["']?data:|["']?#)[^)]{0,80}/.exec(kept);
	if (left) throw new Error(`a url() that is not data: remains: ${left[0]}`);
	if (![...inlined].some((family) => /codicon/i.test(family))) {
		throw new Error('no inlined codicon @font-face remains');
	}
	return kept;
}
