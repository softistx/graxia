/** Where a router records that it is unmasked (`maskErrors: false`): a boolean. Internal, like `ON_DISPOSE`. */
export const EXPOSES_ERRORS = Symbol.for('graxia.router.exposesErrors');

/** Whether `router` is unmasked; a stand-in router without the marker counts as masked. */
export function exposesErrors(router: object): boolean {
	return (router as { [EXPOSES_ERRORS]?: boolean })[EXPOSES_ERRORS] === true;
}
