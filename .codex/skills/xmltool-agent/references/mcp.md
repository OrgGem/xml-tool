# xmltool MCP reference

## Contents

- Server and interface choice
- Shared query fields
- Tools
- Safe agent workflow
- Limitations

## Server and interface choice

Start the stdio server with:

```powershell
xmltool mcp
```

Configure an MCP client with command `xmltool` and argument `mcp`. If tools named `xml_search`, `xml_preview_replace`, `xml_preview_delete`, `xml_apply_plan`, and `xml_validate` are already exposed, call them directly instead of starting another server.

Prefer MCP for agent search/preview/apply flows because outputs are structured. Prefer CLI for structured YAML/JSON rules, saved plan files, progress metrics, or TUI.

## Shared query fields

`xml_search`, `xml_preview_replace`, and `xml_preview_delete` share:

| Field | Type | Default |
|---|---|---|
| `paths` | string array | current directory |
| `pattern` | non-empty string | required |
| `mode` | `literal` or `regex` | `literal` |
| `flags` | string | `u` |
| `ignoreCase` | boolean | `false` |
| `wholeWord` | boolean | `false` |
| `scopes` | scope array | `text`, `attribute-value` |
| `xpath` | string | omitted |
| `namespaces` | prefix-to-URI object | omitted |
| `includes` | glob array | omitted |
| `excludes` | glob array | omitted |
| `maxResults` | integer, 1-50,000 | 10,000 |
| `regexTimeoutMs` | integer, 1-30,000 | 2,000 |

Scopes are `element-name`, `attribute-name`, `attribute-value`, `text`, `cdata`, `comment`, and `raw`.

## Tools

### `xml_search`

Perform a read-only search. Inspect `summary.errors` and `summary.truncated` before planning any mutation. Results include file, XML path, line, column, match, captures, named groups, and context.

Example input:

```json
{
  "paths": ["."],
  "pattern": "SECRET-\\d+",
  "mode": "regex",
  "scopes": ["text"],
  "xpath": "//item[@type='legacy']",
  "maxResults": 1000
}
```

### `xml_preview_replace`

Add `replacement` to the shared query. This creates a read-only, hash-protected preview and returns `planId`, action, match count, and per-file diffs. Replacement supports numbered/named capture templates.

```json
{
  "paths": ["."],
  "pattern": "old-(?<id>\\d+)",
  "mode": "regex",
  "scopes": ["attribute-value"],
  "replacement": "new-$<id>"
}
```

### `xml_preview_delete`

Add `target`: `match`, `value`, `attribute`, `node`, or `unwrap`; it defaults to `node`. Always choose and state the target deliberately.

```json
{
  "paths": ["."],
  "pattern": "obsolete",
  "scopes": ["attribute-value"],
  "target": "attribute"
}
```

### `xml_apply_plan`

Apply a plan created in the same MCP server process:

```json
{
  "planId": "<reviewed-plan-id>",
  "backup": true
}
```

Optionally set `backupDirectory`. Applying is destructive and non-idempotent. Call only after reviewing every returned diff and confirming that writes are within the user's request.

### `xml_validate`

Discover and validate XML without writes:

```json
{
  "paths": ["."],
  "contentDetect": true
}
```

Set `contentDetect` false to inspect known XML extensions only.

## Safe agent workflow

1. Call `xml_search` to confirm path, scope, XPath, and match cardinality.
2. Stop and refine if errors are nonzero or results are truncated.
3. Call exactly one preview mutation using the confirmed query.
4. Review all file names and complete diffs returned by the preview.
5. Ask for clarification if delete target or intended match set is ambiguous.
6. Call `xml_apply_plan` with backups enabled only when authorized.
7. Call `xml_validate`, then `xml_search` again to verify the postcondition.
8. Report apply conflicts or errors; never retry blindly with a broader query.

## Limitations

- Plans are in-memory, scoped to one MCP server process, and limited to the 50 most recent plans. Restarting the server expires them.
- A successful apply removes the plan. Re-preview before another apply.
- Source hashes must still match. On conflict, search and preview again.
- MCP query tools do not expose every CLI discovery/progress option. Use CLI when `contentDetect`, gitignore control, symlink following, concurrency, progress, saved plans, or structured rules are required.
