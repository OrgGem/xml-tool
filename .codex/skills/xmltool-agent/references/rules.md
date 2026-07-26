# Structured YAML/JSON rules

## Contents

- Rule execution model
- Complete example
- Conditions
- Mutation semantics
- Nested-regex guidance
- Validation and execution

## Rule execution model

Use a rule when a task needs reusable configuration or several structural conditions. A rule has four layers:

1. `paths`, `include`, and `exclude` discover candidate files.
2. `select` produces the actual search matches.
3. `where` retains or rejects each selected match using conditions anchored to its selected/containing element.
4. `action` searches, replaces the selected match, or deletes a target containing the selected match.

This distinction is critical: a match found by `where.regex` is a Boolean condition only. The action mutates the `select` match, not the text matched in `where`.

## Complete example

Given:

```xml
<root>
  <item status="old" keep="false"><name>Legacy API</name><note>deprecated-42</note></item>
  <item status="old" keep="true"><name>Legacy API</name><note>deprecated-43</note></item>
</root>
```

Replace only the number in `deprecated-N` when the containing item has `status="old"`, includes a legacy name, and is not marked to keep:

```yaml
version: 1
paths:
  - .
include:
  - '**/*.xml'
exclude:
  - '**/generated/**'

select:
  xpath: //item
  scopes: [text]
  pattern: '(?<=deprecated-)\d+'
  mode: regex
  flags: u

where:
  all:
    - scope: attribute-value
      attribute: status
      equals: old
    - scope: text
      element: name
      regex: '^Legacy\s+API$'
      flags: i
    - not:
        scope: attribute-value
        attribute: keep
        equals: 'true'

action:
  type: replace
  with: '100'
```

Quote YAML regex strings with single quotes so backslashes remain literal.

## Conditions

Compose conditions recursively:

```yaml
where:
  all:
    - scope: attribute-value
      attribute: status
      equals: old
    - any:
        - scope: text
          element: name
          keyword: Legacy
        - scope: text
          element: note
          regex: 'unsupported|obsolete'
          flags: i
    - not:
        scope: attribute-value
        attribute: keep
        equals: 'true'
```

A leaf accepts:

| Field | Purpose |
|---|---|
| `scope` | one scope or an array of scopes |
| `attribute` | require an attribute with this exact name |
| `element` | require content inside an element with this exact name |
| `equals` | exact full-candidate equality |
| `keyword` | literal substring |
| `regex` | JavaScript regex |
| `flags` | JavaScript regex flags |
| `ignoreCase` | case-insensitive equality/literal matching |

Use one of `equals`, `keyword`, or `regex` per leaf. A leaf with only scope/name fields tests existence.

## Mutation semantics

Search-only action:

```yaml
action:
  type: search
```

Replacement action supports the same `$1`, `$&`, `$<name>`, and `$$` templates as CLI replacement:

```yaml
select:
  scopes: [attribute-value]
  pattern: '^Legacy\.(?<rest>.+)$'
  mode: regex
action:
  type: replace
  with: 'Modern.$<rest>'
```

Delete action defaults to `node` if `target` is omitted. Prefer an explicit target:

```yaml
action:
  type: delete
  target: attribute
```

Allowed targets are `match`, `value`, `attribute`, `node`, and `unwrap`.

## Nested-regex guidance

To identify an outer structure and mutate an inner regex, express the outer boundary with `select.xpath` and make the inner regex `select.pattern`. Put additional structural checks under `where`.

Do not model the inner mutation as `where.regex`: it only filters. The rule engine does not currently execute an independent outer-regex extraction followed by an independent inner-regex mutation. If the outer boundary cannot be expressed by XPath, either:

1. create one `raw` regex with capture groups and preserve the surrounding groups; or
2. use a carefully reviewed multi-pass workflow outside the rule engine.

Explain this limitation before choosing a raw or multi-pass mutation.

## Validation and execution

Print the authoritative JSON Schema when uncertain:

```powershell
xmltool schema rule
```

Preview without writes:

```powershell
xmltool run .\rule.yaml --output json --progress never
```

Save for separate review:

```powershell
xmltool run .\rule.yaml --save-plan .\rule-plan.json --progress never
xmltool apply .\rule-plan.json
```

Apply directly only after reviewing the preview:

```powershell
xmltool run .\rule.yaml --apply
```

Keep backups enabled and validate changed paths afterward.
