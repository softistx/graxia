# Troubleshooting

The errors a consumer can hit, headed by the message as it appears. All are `GraxiaConfigError`s thrown
by `createSubgraphSchema` when the schema is built; a message about the SDL starts with `file:line:column`
(see [Errors](./guide/subgraph.md#errors)).

## The type definitions have no federation @link

The SDL has no `@link` to `https://specs.apollo.dev/federation/v2.x`. Federation v1 schemas, which apply
`@key` without a link, are not supported. Add the link with the directives you use:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## Unknown federation version "v2.x" in @link

The url names a version this package does not define, or does not end with the version (a trailing
slash, a missing `/v2.x`). It knows `v2.0` to `v2.9`; link one of them, or upgrade the package when it
gains the version you need.

## A subgraph links the federation specification once

Two `@link`s name the federation specification (often one per file). Keep one and merge the imports:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## "@interfaceObject" needs federation v2.3 or later, and this @link asks for v2.0

An import (or, worded `@name needs federation ...`, an applied directive) arrived in a later version
than the one in the url. Raise the version:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.3"
		import: ["@key", "@interfaceObject"]
	)
```

## "key" is not part of federation v2.x

An import names something no version has. A directive is imported with its `@` (`"@key"`), a type
without (`"FieldSet"`). The message lists what the version has.

## "@shareable" and "@key" are both imported as "@x"

Two imports were renamed to the same name. Give each its own `as:`.

## An @link import is a string such as "@key", or an object such as { name: "@key", as: "@primaryKey" }

An entry of `import:` is neither. Check for a number, an enum value without quotes, or an object
without `name`.

## The "as" of the directive "@key" must be a directive name starting with "@"

A renamed import must keep its kind: `{ name: "@key", as: "@primaryKey" }` for a directive,
`{ name: "FieldSet", as: "Fields" }` for a type (the message then says `must be a type name without "@"`).

## The "as" of the federation @link must be a GraphQL name

The link's own `as:` becomes the prefix of what is not imported (`fed__shareable`), so it must be a
valid name: letters, digits and `_`, not starting with a digit.

## @shareable is not imported by the federation @link

The SDL applies a federation directive by its plain name, and the link does not import it. Import it, or
use the prefixed name:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
# or
type Product @key(fields: "id") {
	name: String @federation__shareable
}
```

## @composeDirective(name: "@audited") names a directive the type definitions do not declare

`@composeDirective` keeps one of your directives in the supergraph; the subgraph must declare it and
link its specification:

```graphql
extend schema
	@link(url: "https://example.org/audit/v1.0", import: ["@audited"])
	@composeDirective(name: "@audited")

directive @audited(by: String) on FIELD_DEFINITION
```

## @composeDirective takes the name of a directive with its "@"

Write `@composeDirective(name: "@audited")`, not `name: "audited"`.

## products.graphql:3:1: Syntax Error: ...

graphql could not parse the SDL at that position. For a bare string the file is `typeDefs` (or
`typeDefs[1]` for the second entry of an array); pass `new Source(sdl, 'products.graphql')` to get the
file name.

## Invalid type definitions: Unknown directive "@x"

From graxia's `createSchema`: the SDL applies a directive nothing declares. For a directive of your own,
add its `directive @x on ...` definition. This message has no position; search the SDL for `@x`.

## Invalid type definitions: Cannot extend type "Product" because it is not defined

`extend type Product` needs a `type Product` in the same subgraph document (only the query root may be
extended alone). Declare the type, with `@extends` if you mean an entity owned elsewhere:

```graphql
type Product @key(fields: "id") @extends {
	id: ID! @external
}
```
