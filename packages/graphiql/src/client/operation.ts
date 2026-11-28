import { getOperationAST, type OperationTypeNode, parse } from 'graphql';

/** The kind of operation a request runs; `undefined` when its query does not parse. */
export function operationOf(request: {
	query: string;
	operationName?: string | null;
}): OperationTypeNode | undefined {
	try {
		return getOperationAST(parse(request.query), request.operationName)
			?.operation;
	} catch {
		return undefined;
	}
}
