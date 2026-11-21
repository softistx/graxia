/**
 * The cases of the federation gateway audit the router does not pass yet,
 * by suite id, then by the index of the case in the suite's `/tests` list,
 * each with the reason in one line.
 *
 * `audit.test.ts` fails when a case listed here passes (remove it) and when
 * a case that is not listed fails (a regression, or a new entry with its reason).
 */
const CRITICAL_ERROR =
	'expects `data: null` on an error marked `CRITICAL_ERROR`: graphql 17 nulls the field only, the router does not apply that rule yet';
const PARTIAL_UNION =
	"returns the field of a union member the audit expects null below a shareable path; upstream's own executor does too, cause open (docs/plan.md, R7)";

export const EXPECTED_FAILURES: Readonly<
	Record<string, Readonly<Record<number, string>>>
> = {
	'corrupted-supergraph-node-id': {
		0: CRITICAL_ERROR,
		5: CRITICAL_ERROR,
	},
	'non-resolvable-interface-object': {
		1: CRITICAL_ERROR,
	},
	'partial-union-complex': {
		0: PARTIAL_UNION,
		1: PARTIAL_UNION,
	},
};

/** How many cases are listed in {@link EXPECTED_FAILURES}. */
export const EXPECTED_FAILURE_COUNT = Object.values(EXPECTED_FAILURES).reduce(
	(count, cases) => count + Object.keys(cases).length,
	0,
);
