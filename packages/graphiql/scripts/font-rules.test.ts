import { describe, expect, test } from 'bun:test';
import { stripLocalFontRules } from './font-rules';

const data = (f: string) =>
	`@font-face{font-family:${f};src:url("data:font/ttf;base64,AAAA")}`;
const file = (f: string) =>
	`@font-face{font-family:${f};src:url(/Users/me/x.ttf)}`;

describe('stripLocalFontRules', () => {
	test('drops a duplicate codicon rule that has an inlined copy', () => {
		const css = `.a{b:c}${data('codicon')}${file('codicon')}`;
		expect(stripLocalFontRules(css)).toBe(`.a{b:c}${data('codicon')}`);
	});

	test('fails on a lone file rule of another family', () => {
		expect(() =>
			stripLocalFontRules(`${data('codicon')}${file('Inter')}`),
		).toThrow('"Inter" has no inlined copy');
	});

	test('fails on a rule that mixes data: and file sources', () => {
		const mixed = `@font-face{font-family:codicon;src:url(data:font/ttf;base64,AAAA),url(x.ttf)}`;
		expect(() => stripLocalFontRules(mixed)).toThrow('mixes');
	});

	test('fails when no inlined codicon rule remains', () => {
		expect(() => stripLocalFontRules(data('Inter'))).toThrow('codicon');
	});

	test('fails on a stray url() outside a font rule', () => {
		expect(() =>
			stripLocalFontRules(`${data('codicon')}.a{background:url(x.png)}`),
		).toThrow('url()');
	});
});
