import { GraphQLError, GraphQLScalarType } from 'graphql';

/**
 * `scalar _Any`: one entity representation, the object a router sends to
 * `_entities` (`{ "__typename": "Product", "id": "1" }`). Anything that is
 * not an object is refused when the arguments are coerced; `__typename` is
 * checked per representation by `_entities`, so one bad item does not fail
 * the others.
 */
export const AnyScalar = new GraphQLScalarType<object, unknown>({
	name: '_Any',
	description:
		'An entity representation: an object with "__typename" and the fields of one of the type\'s keys.',
	coerceInputValue(value) {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) {
			throw new GraphQLError(
				'A representation (_Any) is an object with a "__typename" and the fields of a key, such as { "__typename": "Product", "id": "1" }.',
			);
		}
		return value;
	},
	coerceOutputValue: (value) => value,
});
