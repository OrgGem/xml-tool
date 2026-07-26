# xmltool CLI reference

## Contents

- Runtime and discovery
- Command selection
- Search construction
- Replace and delete
- Plans and validation
- Agent output and exit codes
- PowerShell examples

## Runtime and discovery

Target Windows x64 with Node.js 24 or newer. Check the active binary:

```powershell
Get-Command xmltool
xmltool --version
xmltool capabilities --output json
```

Pass files, directories, or glob patterns as positional paths. With no path, commands use the current directory.

Discovery always accepts explicitly supplied files and known XML extensions. Known extensions include `.xml`, `.xaml`, `.csproj`, `.fsproj`, `.vbproj`, `.props`, `.targets`, `.config`, `.svg`, `.xsd`, `.xsl`, `.xslt`, `.resx`, `.nuspec`, `.plist`, and `.pom`. For directory discovery, a custom extension is accepted only when its entire content parses as valid XML. Use `--no-content-detect` to skip custom-extension detection.

Discovery excludes `.git`, `node_modules`, `dist`, `coverage`, and `.xmltool`, respects the root `.gitignore`, and defaults to a 64 MiB maximum file size. Relevant controls:

```text
--include <glob>          repeatable include filter
--exclude <glob>          repeatable exclude filter
--no-gitignore            ignore .gitignore rules
--follow-symlinks         disabled by default
--max-file-size <bytes>   default 67108864
--concurrency <count>     default 4
```

## Command selection

| Goal | Command |
|---|---|
| Find content without writes | `search` |
| Preview or apply text replacement | `replace` |
| Preview or apply explicit deletion | `delete` |
| Execute reusable YAML/JSON conditions | `run` |
| Apply a saved hash-protected plan | `apply` |
| Discover and parse-check XML | `validate` |
| Show tool contract | `capabilities` |
| Print structured-rule schema | `schema rule` |
| Interactive terminal UI | `tui` |
| Start stdio MCP server | `mcp` |

## Search construction

Supply `-p`/`--pattern`. Matching is literal unless `--regex` is present.

```powershell
xmltool search . -p 'Legacy.Api' --scope 'text,attribute-value'
xmltool search . -p '(?<=version=)\d+' --regex --flags 'iu' --scope attribute-value
```

Available scopes:

| Scope | Candidate content |
|---|---|
| `element-name` | opening and matching closing element name |
| `attribute-name` | attribute name |
| `attribute-value` | decoded attribute value |
| `text` | decoded XML text node |
| `cdata` | CDATA content |
| `comment` | comment content |
| `raw` | complete source document |

The default scopes are `text,attribute-value`. Prefer a narrow scope to prevent edits in structurally unrelated content.

Use XPath 3.1 to constrain candidates:

```powershell
xmltool search . -p 'old' --xpath '//PackageReference' --scope attribute-value
xmltool search . -p 'old' --xpath '//msb:PackageReference' `
  --namespace 'msb=http://schemas.microsoft.com/developer/msbuild/2003' `
  --scope attribute-value
```

Repeat `--namespace` for multiple mappings. XPath selects the node boundary; scope controls which content inside the selection becomes searchable.

JavaScript regex runs in a Worker Thread. Defaults: flags `u`, timeout 2000 ms per file. Supported flags are `d`, `i`, `m`, `s`, `u`, and `v`; `g` and `y` are managed by the tool, and `u` cannot be combined with `v`. Use `--regex-timeout <ms>` only when justified. Use `--max-results <count>` to adjust the default limit of 10,000.

## Replace and delete

Replacement is preview-only unless `--apply` is supplied:

```powershell
xmltool replace . -p 'old-(\d+)' --regex --scope attribute-value --with 'new-$1'
xmltool replace . -p 'old-(?<id>\d+)' --regex --scope text --with 'new-$<id>'
```

Replacement templates support:

- `$1` through `$99`: numbered capture
- `$<name>`: named capture
- `$&`: complete match
- `$$`: literal dollar sign

Use PowerShell single quotes around the replacement so PowerShell does not expand `$1` or `$<name>`. XML text and attribute entities are encoded safely; resulting XML is parsed again before writing.

Deletion requires a target:

```powershell
xmltool delete . -p 'obsolete-\d+' --regex --scope text --target match
xmltool delete . -p 'DeprecatedSetting' --scope element-name --target node
xmltool delete . -p 'secret' --scope attribute-value --target attribute
```

Targets:

| Target | Result |
|---|---|
| `match` | delete only matched characters |
| `value` | clear the entire candidate value; a `raw` document value would be invalid XML and is rejected |
| `attribute` | delete the complete containing attribute |
| `node` | delete the complete containing element |
| `unwrap` | delete element tags and retain children |

Preview first, review every diff, then repeat with `--apply` only when authorized. Backups are on by default. `--no-backup` disables them; `--backup-dir <directory>` centralizes them.

## Plans and validation

Save a previewed plan for a separate review/apply step:

```powershell
xmltool replace . -p old --scope text --with new --save-plan .\change-plan.json
xmltool apply .\change-plan.json
```

Plans store SHA-256 preconditions. If any source changes after preview, applying reports a conflict and does not silently overwrite it. Generate a fresh preview instead of editing or bypassing the hash.

Validate before and after sensitive mutations:

```powershell
xmltool validate . --output json
xmltool validate . --no-content-detect --output json
```

## Agent output and exit codes

Use JSON for programmatic inspection:

```powershell
xmltool search . -p keyword --output json --progress never --no-color
xmltool search . -p keyword --output ndjson --progress never --no-color
```

JSON search output contains `query`, per-file `results`, and `summary` with `filesScanned`, `filesMatched`, `matches`, `errors`, and `truncated`. Each match contains `file`, `scope`, XML `path`, `line`, `column`, matched text, captures, named groups, and context. NDJSON emits one `match` or `error` per line followed by a `summary` record.

Progress uses stderr, so stdout remains machine-readable. `--progress auto` displays live discovery/processing metrics only in a TTY; `always` forces it and `never` disables it.

Only `search`, `replace`, `delete`, and `run` accept `--progress`. Do not pass it to `validate`, `apply`, `capabilities`, `schema`, `tui`, or `mcp`.

| Exit code | Meaning |
|---:|---|
| `0` | success or matches found |
| `1` | no matches or no changes |
| `2` | invalid command, option, regex, or rule |
| `3` | XML parse, I/O, or apply error |
| `4` | stale plan conflict |

## PowerShell examples

Find a regex only inside a structural selection:

```powershell
xmltool search . --xpath "//item[@type='legacy']" --scope text `
  -p 'SECRET-\d+' --regex --output json --progress never
```

Replace that inner match safely:

```powershell
xmltool replace . --xpath "//item[@type='legacy']" --scope text `
  -p 'SECRET-\d+' --regex --with '[REDACTED]'
```

When no XPath can express the outer boundary, one raw regex can retain surrounding captures:

```powershell
xmltool replace . --scope raw --regex --flags 'su' `
  -p '(<item\b[^>]*type="legacy"[^>]*>.*?)(SECRET-\d+)(.*?</item>)' `
  --with '$1[REDACTED]$3'
```

Prefer XPath over this raw approach. Raw regex does not model arbitrary nested XML reliably.
