---
name: xmltool-agent
description: Use the Windows xmltool CLI or MCP tools to discover, validate, search, preview, replace, delete, or structurally filter XML content. Trigger for XML-aware work on .xml, .xaml, .csproj, .props, .targets, .config, .svg, .xsd, .xsl/.xslt, .resx, .nuspec, .plist, .pom, or XML stored under custom extensions, especially when the task needs literal/regex matching, XPath 3.1, YAML/JSON rules, lossless edits, diffs, backups, or agent-readable JSON/NDJSON output.
---

# XMLTool Agent

Use `xmltool` as the primary interface for XML search and mutation on Windows. Prefer XML-aware scopes and XPath over treating XML as unstructured text.

## Establish the interface

1. Run `xmltool --version` before the first operation. Run `xmltool capabilities --output json` when behavior or version compatibility is uncertain.
2. Use exposed MCP tools for agent workflows when available. Otherwise request JSON from the CLI. Add `--progress never` only to `search`, `replace`, `delete`, and `run`; `validate`, `apply`, and `capabilities` do not accept that option.
3. Use `xmltool tui <paths...>` only when the user explicitly wants an interactive terminal session.
4. If `xmltool` is unavailable, report the missing dependency. Do not perform a global installation unless the user authorizes it. In the xmltool source repository, use `pnpm dev -- <command>` as a local fallback.

Read [references/cli.md](references/cli.md) before composing non-trivial CLI commands or interpreting exit codes. Read [references/rules.md](references/rules.md) before creating a YAML/JSON rule. Read [references/mcp.md](references/mcp.md) before using or configuring the MCP server.

## Follow the safe workflow

1. Resolve the intended paths, file filters, XML scope, and structural boundary.
2. Start read-only with `search` or `xml_search`. Prefer the narrowest useful path, `--include`, XPath, and scope.
3. Inspect every result plus `summary.errors` and `summary.truncated`. Fix or exclude parse errors. Narrow the query or deliberately raise `--max-results` if truncated.
4. For mutation, generate a preview with `replace`, `delete`, `xml_preview_replace`, or `xml_preview_delete`. Do not add `--apply` during discovery.
5. Review the exact file list, match count, delete target, and complete diff. If the result is broader than the request, refine and preview again.
6. Apply only when writing files is within the user's request. Keep backups enabled unless the user explicitly requests otherwise.
7. Run `xmltool validate <changed-paths>` and repeat the search after applying. Confirm expected matches disappeared or changed and unexpected matches did not appear.
8. Report changed files, applied count, backups, conflicts, validation failures, and remaining matches.

## Choose the query model

- Use literal matching for fixed strings.
- Use JavaScript regex for variable text. Quote patterns and replacements with PowerShell single quotes when they contain `$`, backslashes, or capture references.
- Use XPath to express the containing XML structure, then apply the regex only to `text`, `attribute-value`, or another narrow scope inside that selection.
- Use a structured rule for reusable searches or nested `all`/`any`/`not` conditions within a selected element.
- Use `raw` only when XML scopes and XPath cannot express the task. Raw regex is fragile around namespaces, entities, comments, nesting, and formatting.

For a structure boundary plus an inner regex, prefer:

```powershell
xmltool replace . --xpath "//item[@type='legacy']" --scope text `
  -p 'SECRET-\d+' --regex --with '[REDACTED]'
```

The current rule model does not execute two independent nested regex passes. `where.regex` filters selected matches; the action still mutates the `select` match. If XPath cannot express the outer boundary, use one regex with capture groups and preserve the surrounding groups, or explain this limitation before proposing a multi-pass workflow.

## Select deletion semantics explicitly

- `match`: remove only the matched substring.
- `value`: clear the containing text, CDATA, comment, or attribute value. Clearing a `raw` document value would make invalid XML and is rejected; use `match` or `node` instead.
- `attribute`: remove the entire containing attribute.
- `node`: remove the entire containing element.
- `unwrap`: remove the containing element tags but preserve its children.

Never rely on an empty replacement to imply deletion. Use `delete` and state the target.

## Preserve machine-readable output

- Send CLI results to JSON for bounded results and NDJSON for streaming or large result sets.
- Keep progress on stderr. Use `--progress never` on `search`, `replace`, `delete`, or `run` when another process parses stdout. Never pass this option to commands that do not expose progress.
- Treat exit code `1` as "no matches/no changes," not an execution failure. Treat `2` as invalid input, `3` as XML/I/O/apply error, and `4` as a stale-plan conflict.
- Treat a stale-plan conflict as a signal to search and preview again. Never bypass the SHA-256 precondition.

## Apply mutation guardrails

- Never mutate from a query that contains parse errors or truncated results.
- Keep preview and apply as separate reasoning steps even when the user already authorized the final change.
- Preserve the default atomic write, XML re-validation, batch rollback, and backup behavior.
- Avoid `--no-backup` unless explicitly requested.
- After applying, inspect repository diffs when source control is available; do not revert unrelated user changes.
