# Composition

A router serves one schema, the supergraph, built from the SDL of every subgraph. Composing it checks
that the subgraphs fit together: that a field two of them resolve is shareable, that every field can be
reached through a `@key`, that a type has the same kind everywhere.

`composeSupergraph` does it, and when the subgraphs do not fit, each error names the subgraph, the file
and line, and what to change. `checkSupergraph` then compares the new supergraph with the one it replaces
and lists the changes that break a client.

## Install the composer

Composition runs on [`@theguild/federation-composition`](https://www.npmjs.com/package/@theguild/federation-composition)
(MIT), an optional peer of this package. A subgraph does not need it; the process that composes does:

```sh
bun add @theguild/federation-composition
```

## Compose

```ts
import {
	composeSupergraph,
	formatCompositionErrors,
} from '@softistx/graxia-federation/compose';

const result = await composeSupergraph([
	{
		name: 'products',
		url: 'http://products.internal/graphql',
		file: 'products.graphql',
	},
	{
		name: 'reviews',
		url: 'http://reviews.internal/graphql',
		file: 'reviews.graphql',
	},
]);

if (!result.ok) {
	console.error(formatCompositionErrors(result.errors));
	process.exit(1);
}
await Bun.write('supergraph.graphql', result.supergraphSdl);
console.log(`supergraph ${result.id}`);
```

### Subgraphs

| Field      | What it is                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | The subgraph's name in the supergraph, unique in the list. It is the name `subgraphAuth` and the router know the subgraph by.                  |
| `url`      | The url the router calls. It is written to the supergraph.                                                                                     |
| `file`     | The path of the SDL file, relative to the working directory. Errors carry the path as given.                                                   |
| `typeDefs` | The SDL itself, instead of `file`: a string, a graphql `Source`, a parsed document, or an array of them, as `createSubgraphSchema` takes them. |

Give `file` or `typeDefs`, never both. SDL given as a string has no file: its errors carry a line and a
column only. Wrap it in a `Source` to name it:

```ts
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { Source } from 'graphql';

// the SDL from wherever you keep it: here, the answer of the subgraph's `_service { sdl }`
declare const sdl: string;

await composeSupergraph([
	{
		name: 'products',
		url: 'http://products.internal/graphql',
		typeDefs: new Source(sdl, 'products.graphql'),
	},
]);
```

The SDL is what the subgraph serves from `_service { sdl }`: the document as written, with its federation
`@link`. To compose running subgraphs, query each one for it (a subgraph behind `subgraphAuth` wants the
call [signed](./securing-a-subgraph.md)) and pass the answer as `typeDefs`.

### The result

`composeSupergraph` resolves to one of two shapes; test `ok`:

| `ok`    | Fields                | What they are                                                                                               |
| ------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `true`  | `supergraphSdl`, `id` | The supergraph SDL with its `join__` directives, and its SHA-256 in hexadecimal: the same SDL, the same id. |
| `false` | `errors`              | At least one `CompositionError`, in the composer's order.                                                   |

A composition that fails does not throw: a watcher or a CI step reads `errors` and decides. A composer
that throws, or answers with nothing, is one error with the code `COMPOSITION_ERROR` in the same shape.
What throws, as a `GraxiaConfigError`, is a call that cannot compose at all: an empty list, a repeated
name, the peer not installed, a file that does not exist. They are checked in that order, so the peer is
asked for before a file is read.

## Errors

Each `CompositionError` has:

| Field                                | What it is                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `code`                               | The composer's code, the ones Apollo Federation documents: `INVALID_FIELD_SHARING`, `SATISFIABILITY_ERROR`… |
| `message`                            | The composer's message.                                                                                     |
| `fix`                                | What to change, in a sentence or two, from a table by code.                                                 |
| `coordinate`                         | The type or field the message is about, such as `Product.name`. Absent when none was found.                 |
| `locations`                          | One `{ subgraph, file, line, column }` per subgraph the message names.                                      |
| `subgraph`, `file`, `line`, `column` | The first location, flattened: enough for an editor link or a one-line report.                              |

`formatCompositionErrors(errors)` prints them as text:

```
The subgraphs do not compose (1 error).

products.graphql:7:3 (subgraph "products"): INVALID_FIELD_SHARING
  and reviews.graphql:4:3 (subgraph "reviews")
  Non-shareable field "Product.name" is resolved from multiple subgraphs: it is resolved from subgraphs "products" and "reviews" and defined as non-shareable in all of them
  Fix: Add @shareable to the field in every subgraph that resolves it, or keep it in one subgraph and mark it @external in the others. To move the field, use @override(from: "<subgraph>") in its new subgraph.
```

To print them another way (JSON for CI annotations, an overlay), read the fields:

```ts
if (!result.ok) {
	for (const { file, line, column, code, message, fix } of result.errors) {
		// file is absent for SDL given as a string, line and column when the composer names a subgraph only
		const where = [
			file && `file=${file}`,
			line && `line=${line}`,
			column && `col=${column}`,
		].filter(Boolean);
		console.log(`::error ${where.join(',')}::${code}: ${message} ${fix}`);
	}
}
```

`errors` exists only on a result whose `ok` is `false`, so test `ok` first. `subgraph`, `file`, `line` and
`column` are each optional: an error between subgraphs that quotes no type or field has a `subgraph` and
no `line`, and an error about the whole supergraph has none of them.

### Where the position comes from

For an error inside one subgraph (invalid GraphQL, a wrong `@key`), the composer gives the position and it
is exact. For an error between subgraphs, the composer gives a message only: the position is found by
looking up the first type or field the message quotes (`"Product.name"`) in the SDL of each subgraph it
names. When a subgraph does not declare the field, its location points at the type. When nothing is found,
the location still has the `subgraph` and its `file`, without a `line`; some errors (`NO_QUERIES`) concern
no subgraph and have no location.

A syntax error in a subgraph is reported the same way, as an `INVALID_GRAPHQL` error with its position, and
the other subgraphs are still parsed, so one run lists every file that does not parse.

### The frequent ones

| Code                              | What happened                                                                          | The fix                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `INVALID_FIELD_SHARING`           | Two subgraphs resolve one field and it is not `@shareable` in both.                    | `@shareable` in every subgraph, or one owner and `@external` in the others, or `@override` to move it.     |
| `SATISFIABILITY_ERROR`            | A query the supergraph allows cannot be planned: no `@key` leads to the field.         | A `@key` on the type in the subgraph that has the field, or the field `@shareable` where the query starts. |
| `KEY_INVALID_FIELDS`              | `@key(fields:)` names a field the type does not declare in that subgraph.              | Add the field or correct the selection.                                                                    |
| `EXTERNAL_UNUSED`                 | A field is `@external` and no `@key`, `@requires` or `@provides` uses it.              | Remove it, or use it.                                                                                      |
| `EXTERNAL_MISSING_ON_BASE`        | A field is `@external` in every subgraph that lists it: nothing resolves it.           | Declare it without `@external` in its owner.                                                               |
| `FIELD_TYPE_MISMATCH`             | A field has two different types in two subgraphs.                                      | The same named type everywhere.                                                                            |
| `UNKNOWN_FEDERATION_LINK_VERSION` | A `@link` asks for a federation version the composer does not know.                    | v2.0 to v2.9.                                                                                              |
| `INVALID_GRAPHQL`                 | A subgraph is not valid on its own: syntax, an unknown type, a directive not imported. | Correct the SDL at the position.                                                                           |

[Troubleshooting](../troubleshooting.md#composition) has an entry per message. A code outside the table
of fixes gets a general hint; the codes are [Apollo Federation's](https://www.apollographql.com/docs/graphos/reference/federation/errors).

## Checking for breaking changes

A supergraph that composes can still break the clients of the one it replaces: a field is gone, an
argument became required. `checkSupergraph(previousSdl, nextSdl)` compares the two before the new one is
served. It needs no composer and reads no file: it takes the two supergraph SDLs as text.

```ts
import {
	checkSupergraph,
	composeSupergraph,
	formatCompositionErrors,
} from '@softistx/graxia-federation/compose';

const result = await composeSupergraph([
	{
		name: 'products',
		url: 'http://products.internal/graphql',
		file: 'products.graphql',
	},
	{
		name: 'reviews',
		url: 'http://reviews.internal/graphql',
		file: 'reviews.graphql',
	},
]);
if (!result.ok) throw new Error(formatCompositionErrors(result.errors));

// the supergraph being served: the file the last run wrote
const previous = Bun.file('supergraph.graphql');
if (await previous.exists()) {
	const check = checkSupergraph(await previous.text(), result.supergraphSdl);
	if (!check.ok) {
		for (const { supergraph, message, fix } of check.errors) {
			console.error(`${supergraph} supergraph: ${message}\n  Fix: ${fix}`);
		}
		process.exit(1);
	}
	for (const { type, message, fix } of check.breaking) {
		console.error(`${type}: ${message}\n  Fix: ${fix}`);
	}
	if (check.breaking.length > 0) process.exit(1);
}
await Bun.write('supergraph.graphql', result.supergraphSdl);
```

```
FIELD_REMOVED: Field Product.price was removed.
  Fix: Keep the field and mark it @deprecated until no operation selects it. If it was hidden with @inaccessible, remove the directive; if a subgraph stopped declaring it, declare it again.
```

### What is compared

Not the two SDLs as text: each is first reduced to its **API schema**, the schema a client of the router
can query. `apiSchemaFromSupergraph` does it, and takes out of the supergraph:

- the definitions and the applications of every specification its `@link`s name: `@link`, `@join__type`,
  `@join__field`, `join__Graph`, `link__Import`, `@tag`…, under the names the `@link` gives them (`as:`,
  `import:`). Those of `link`, `join` and `inaccessible` go whatever the SDL links;
- what `@inaccessible` hides: a type, a field, an argument, an input field, an enum value, and a hidden
  type among the members of a union, the interfaces of a type or the root operation types (a hidden
  `Mutation` leaves an API schema with no mutation).

A supergraph in the legacy `@core` format (Federation 1) is only partly reduced: its machinery is named by
`@core`, not `@link`, so `@core`, `core__Purpose` and the specs `@core` declares (such as `@tag`) stay in
the schema. The `join__*` items and `@inaccessible` are still taken out, since those names are read
whatever the SDL links. Compose with this package, or pass API schemas.

So a field that moves from one subgraph to another, a subgraph url that changes or a new `@key` is no
change, and a field that gains `@inaccessible` is a **removed** field, as a client sees it. A schema
with no machinery comes back as it is, so the previous side can also be an API schema you kept.

The two API schemas are compared with graphql's `findSchemaChanges`. One kind of entry never shows: a
standard scalar (`Int`, `Float`…) that nothing uses any more, or that is used for the first time. graphql
alone lists it as a removed or an added type, which only repeats the change that used it. Both schemas
are compared with every standard scalar in them, so only that change is listed.

```ts
import { apiSchemaFromSupergraph } from '@softistx/graxia-federation/compose';
import { printSchema } from 'graphql';

// the text of a supergraph, such as `result.supergraphSdl`
declare const supergraphSdl: string;

const api = apiSchemaFromSupergraph(supergraphSdl);
if (api.ok) await Bun.write('api.graphql', printSchema(api.schema));
```

### The result of a check

`checkSupergraph` returns (it is not async) one of two shapes; test `ok`:

| `ok`    | Fields                                     | What they are                                                                                     |
| ------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `true`  | `changes`, `breaking`, `dangerous`, `safe` | Every change in graphql's order, and the same changes by severity. Each list can be empty.        |
| `false` | `errors`                                   | At least one `SupergraphCheckError`: one of the two SDLs could not be read. Nothing was compared. |

**`ok: true` says the comparison ran, not that nothing breaks.** The next supergraph can replace the
previous one when `breaking` is empty.

Each `SupergraphChange` has:

| Field      | What it is                                                                         |
| ---------- | ---------------------------------------------------------------------------------- |
| `severity` | `breaking`, `dangerous` or `safe`.                                                 |
| `type`     | graphql's change type: `FIELD_REMOVED`, `ARG_CHANGED_KIND`, `VALUE_ADDED_TO_ENUM`… |
| `message`  | graphql's description, such as `Field Product.price was removed.`                  |
| `fix`      | What to do about it, in a sentence or two, from a table by type.                   |

| Severity    | What it means                                                       | Examples                                                                                                           |
| ----------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `breaking`  | Operations clients send today are refused, or answer another shape. | A removed type, field, argument or enum value; a field or an argument whose type changed; a new required argument. |
| `dangerous` | Operations still validate, and what they get can change.            | A new enum value or union member; a new optional argument or input field; a default value that changed.            |
| `safe`      | Operations are as they were.                                        | A new type or field; a description; a field that became non-null; an argument that became optional.                |

The classes are graphql's own (`BreakingChangeType`, `DangerousChangeType`, `SafeChangeType`). The check
reads the schemas only: it does not know which operations clients really send, so a removed field nobody
selects is still `breaking`.

### An SDL that cannot be read

An SDL that does not parse, or whose API schema is not a valid schema, does not throw: `ok` is `false`.
Each `SupergraphCheckError` has:

| Field                    | What it is                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `supergraph`             | `previous` or `next`: which of the two SDLs. The errors of both are listed, the previous one's first.          |
| `code`                   | `INVALID_GRAPHQL` for SDL that does not parse, `INVALID_API_SCHEMA` for SDL whose public part is not a schema. |
| `message`                | graphql's message.                                                                                             |
| `fix`                    | What to change.                                                                                                |
| `file`, `line`, `column` | The position, when graphql gives one. `file` is the name of a `Source`; SDL given as a string has none.        |

Pass a graphql `Source` to name the file: `checkSupergraph(new Source(text, 'supergraph.graphql'), next)`.
`apiSchemaFromSupergraph` reports the same errors, without `supergraph`.
[Troubleshooting](../troubleshooting.md#checking-a-supergraph) has an entry per message.

## Federation versions

The composer accepts a federation `@link` from v2.0 to v2.9, the versions `createSubgraphSchema` builds.
Subgraphs on different versions compose together. A newer composer in the peer range (0.30) also composes
subgraphs written elsewhere that link a federation version past v2.9.

## `@cost` and `@listSize`

graxia defines `@cost` and `@listSize` for its own cost limit. A subgraph that applies them **without
importing them** from its federation `@link` keeps them to itself: `_service { sdl }` carries their
definitions, `composeSupergraph` adds them to SDL read from a file, and the supergraph leaves them out, so
the router does not see the weights. **Imported** (`import: ["@cost", "@listSize"]`, v2.9), they are the
federation ones and the composer copies them to the supergraph.

`composeSupergraph` adds the two definitions to **any** SDL that applies `@cost` or `@listSize` without
importing or declaring them, whatever server wrote it: nothing in SDL tells a graxia subgraph from another.
A subgraph that means its own directive under one of these names declares it (`directive @cost(…) on …`),
and its declaration is the one kept.

## Traps

- **The composer is not Apollo's.** It is the Guild's MIT composer, which follows the same specification
  and the same error codes, but it gives no composition hints and can differ on an edge case. Apollo's
  composition library has another licence (Elastic License 2.0) and is never a dependency of this package.
- **A position between subgraphs is a best guess** from the message, as described above. The `subgraph`
  is reliable; treat the `line` as where to start reading.
- **`url` is required**, even for a supergraph you only check: it is part of the supergraph SDL, and so of
  its `id`.
- **A check compares schemas, not usage.** `breaking` lists what can break a client, whether or not one
  sends such an operation. To let a planned removal through, read `breaking` and decide: the result is
  data, and nothing exits for you.
- **Check before you overwrite.** The previous supergraph is the file the last run wrote: compare first,
  write after, as in the example above.
- **`file` paths are relative to the working directory**, not to the module that calls
  `composeSupergraph`. Build an absolute path with `new URL('./products.graphql', import.meta.url).pathname`
  when the two differ.
