/** What the audit compares for one case: `data`, and whether there are errors when the case says so. */
export interface AuditOutcome {
	data: unknown;
	/** `null` when the case does not say whether errors are expected. */
	errors: boolean | null;
}

/** One case the router does not pass yet. */
export interface ExpectedFailure {
	/** Why it fails, in one line, with the issue that tracks it. */
	reason: string;
	/** What the router answers today: a case that fails another way is a change to look at. */
	received: AuditOutcome;
}

const CRITICAL_ERROR =
	'expects `data: null` on an error marked `CRITICAL_ERROR`: graphql 17 nulls the field only, the router does not apply that rule yet (#221)';
const PARTIAL_UNION =
	"returns the field of a union member the audit expects null below a shareable path; upstream's own executor does too, cause open (#222)";

const label = 'common label';

/**
 * The cases of the federation gateway audit the router does not pass yet,
 * by suite id, then by the index of the case in the suite's `/tests` list.
 *
 * `audit.test.ts` fails when a case listed here passes (remove it), when it
 * fails with another answer than `received`, and when a case that is not
 * listed fails (a regression, or a new entry with its reason).
 */
export const EXPECTED_FAILURES: Readonly<
	Record<string, Readonly<Record<number, ExpectedFailure>>>
> = {
	'corrupted-supergraph-node-id': {
		0: {
			reason: CRITICAL_ERROR,
			received: { data: { node: null }, errors: true },
		},
		5: {
			reason: CRITICAL_ERROR,
			received: {
				data: { account: null, chat: { __typename: 'Chat' } },
				errors: true,
			},
		},
	},
	'non-resolvable-interface-object': {
		1: {
			reason: CRITICAL_ERROR,
			received: { data: { a: null }, errors: true },
		},
	},
	'partial-union-complex': {
		0: {
			reason: PARTIAL_UNION,
			received: {
				data: {
					rootA: {
						wrapper: {
							actions: [
								{ __typename: 'Common', label },
								{ __typename: 'OnlyA', a: 'only a' },
							],
						},
					},
				},
				errors: null,
			},
		},
		1: {
			reason: PARTIAL_UNION,
			received: {
				data: {
					rootB: {
						wrapper: {
							actions: [
								{ __typename: 'Common', label },
								{ __typename: 'OnlyB', b: 'only b' },
							],
						},
					},
				},
				errors: null,
			},
		},
	},
};

/** How many cases are listed in {@link EXPECTED_FAILURES}. */
export const EXPECTED_FAILURE_COUNT = Object.values(EXPECTED_FAILURES).reduce(
	(count, cases) => count + Object.keys(cases).length,
	0,
);
