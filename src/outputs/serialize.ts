import type { ApplyReport, ChangePlan, SearchResponse } from "../core/model.js";

export function serializableSearch(response: SearchResponse): object {
  return {
    query: response.query,
    results: response.results.map((result) => ({
      file: result.file,
      ...(result.error ? { error: result.error } : {}),
      matches: result.matches.map((match) => ({
        id: match.id,
        candidateId: match.candidateId,
        file: match.file,
        scope: match.scope,
        path: match.path,
        line: match.line,
        column: match.column,
        match: match.match,
        captures: match.captures,
        groups: match.groups,
        context: match.context
      }))
    })),
    summary: response.summary
  };
}

export function searchAsNdjson(response: SearchResponse): string {
  const lines: string[] = [];
  for (const result of response.results) {
    if (result.error) lines.push(JSON.stringify({ type: "error", file: result.file, error: result.error }));
    for (const match of result.matches) {
      lines.push(
        JSON.stringify({
          type: "match",
          id: match.id,
          file: match.file,
          scope: match.scope,
          path: match.path,
          line: match.line,
          column: match.column,
          match: match.match,
          captures: match.captures,
          groups: match.groups,
          context: match.context
        })
      );
    }
  }
  lines.push(JSON.stringify({ type: "summary", ...response.summary }));
  return lines.join("\n");
}

export function serializablePlan(plan: ChangePlan): object {
  return plan;
}

export function serializableApplyReport(report: ApplyReport): object {
  return report;
}
