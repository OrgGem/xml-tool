import pc from "picocolors";
import type { ApplyReport, ChangePlan, SearchResponse } from "../core/model.js";

export function renderSearchHuman(response: SearchResponse, color = true): string {
  const c = colors(color);
  const lines: string[] = [];
  for (const result of response.results) {
    if (result.error) {
      lines.push(`${c.red("error")} ${result.file}: ${result.error}`);
      continue;
    }
    for (const match of result.matches) {
      lines.push(`${c.cyan(match.file)}:${c.yellow(String(match.line))}:${c.yellow(String(match.column))}`);
      lines.push(`  ${c.dim(`${match.scope} ${match.path}`)}`);
      lines.push(`  ${highlight(match.context, match.match, c)}`);
    }
  }
  lines.push(
    c.bold(
      `${response.summary.matches} match(es) in ${response.summary.filesMatched}/${response.summary.filesScanned} file(s)` +
        (response.summary.errors ? `, ${response.summary.errors} error(s)` : "") +
        (response.summary.truncated ? ", truncated" : "")
    )
  );
  return lines.join("\n");
}

export function renderPlanHuman(plan: ChangePlan, color = true): string {
  const c = colors(color);
  if (plan.files.length === 0) return c.yellow("No changes planned.");
  const lines = [
    c.bold(`Plan ${plan.id}: ${plan.action}, ${plan.matches} match(es), ${plan.files.length} file(s)`),
    ""
  ];
  for (const file of plan.files) lines.push(colorizeDiff(file.diff, c), "");
  lines.push(c.yellow("Preview only. Use --apply or save and run `xmltool apply <plan.json>` to write files."));
  return lines.join("\n");
}

export function renderApplyHuman(report: ApplyReport, color = true): string {
  const c = colors(color);
  const lines = report.files.map((file) => {
    const status =
      file.status === "applied"
        ? c.green(file.status)
        : file.status === "skipped"
          ? c.yellow(file.status)
          : c.red(file.status);
    return `${status} ${file.file}${file.backup ? ` (backup: ${file.backup})` : ""}${file.error ? `: ${file.error}` : ""}`;
  });
  lines.push(c.bold(`${report.applied} applied, ${report.conflicts} conflict(s), ${report.errors} error(s)`));
  return lines.join("\n");
}

function colorizeDiff(diff: string, c: ReturnType<typeof colors>): string {
  return diff
    .split("\n")
    .map((line) => {
      if (line.startsWith("+++") || line.startsWith("---")) return c.bold(line);
      if (line.startsWith("+")) return c.green(line);
      if (line.startsWith("-")) return c.red(line);
      if (line.startsWith("@@")) return c.cyan(line);
      return line;
    })
    .join("\n");
}

function highlight(line: string, match: string, c: ReturnType<typeof colors>): string {
  const index = line.indexOf(match);
  if (index === -1 || !match) return line;
  return line.slice(0, index) + c.bold(c.red(match)) + line.slice(index + match.length);
}

function colors(enabled: boolean) {
  const identity = (value: string): string => value;
  return enabled
    ? { red: pc.red, green: pc.green, yellow: pc.yellow, cyan: pc.cyan, bold: pc.bold, dim: pc.dim }
    : { red: identity, green: identity, yellow: identity, cyan: identity, bold: identity, dim: identity };
}
