import { createHash } from "node:crypto";
import { createTwoFilesPatch } from "diff";
import type {
  Candidate,
  ChangePlan,
  DeleteTarget,
  FileChange,
  FileSearchResult,
  SearchMatch,
  SearchResponse,
  TextEdit,
  XmlAttribute,
  XmlElementNode
} from "../model.js";
import { encodeXmlAttributeValue, encodeXmlTextValue } from "../xml/entities.js";
import { parseXmlSource } from "../xml/parser.js";

export function createReplacePlan(response: SearchResponse, replacement: string): ChangePlan {
  assertMutationInputIsClean(response);
  const changes = response.results
    .map((result) => buildReplaceFileChange(result, replacement))
    .filter((change): change is FileChange => change !== undefined);
  return finalizePlan("replace", changes, response.summary.matches, { replacement });
}

export function createDeletePlan(response: SearchResponse, target: DeleteTarget): ChangePlan {
  assertMutationInputIsClean(response);
  const changes = response.results
    .map((result) => buildDeleteFileChange(result, target))
    .filter((change): change is FileChange => change !== undefined);
  return finalizePlan("delete", changes, response.summary.matches, { deleteTarget: target });
}

function buildReplaceFileChange(result: FileSearchResult, replacement: string): FileChange | undefined {
  if (!result.document || result.matches.length === 0) return undefined;
  const grouped = groupMatchesByCandidate(result.matches);
  const edits: TextEdit[] = [];

  for (const matches of grouped.values()) {
    const candidate = matches[0]?.candidate;
    if (!candidate) continue;
    const updatedValue = replaceOccurrences(candidate.value, matches, replacement);
    const encoded = encodeCandidateValue(candidate, updatedValue);
    edits.push({
      start: candidate.span.start,
      end: candidate.span.end,
      replacement: encoded,
      reason: `replace ${candidate.scope} at ${candidate.path}`,
      matchIds: matches.map((match) => match.id)
    });

    if (candidate.scope === "element-name" && candidate.node.kind === "element" && candidate.node.closeNameSpan) {
      edits.push({
        start: candidate.node.closeNameSpan.start,
        end: candidate.node.closeNameSpan.end,
        replacement: updatedValue,
        reason: `rename closing element at ${candidate.path}`,
        matchIds: matches.map((match) => match.id)
      });
    }
  }
  return buildFileChange(result, edits);
}

function buildDeleteFileChange(result: FileSearchResult, target: DeleteTarget): FileChange | undefined {
  if (!result.document || result.matches.length === 0) return undefined;
  const grouped = groupMatchesByCandidate(result.matches);
  const edits: TextEdit[] = [];

  for (const matches of grouped.values()) {
    const candidate = matches[0]?.candidate;
    if (!candidate) continue;
    if (target === "match") {
      const updated = replaceOccurrences(candidate.value, matches, "");
      edits.push(editForCandidate(candidate, encodeCandidateValue(candidate, updated), matches, "delete matched text"));
    } else if (target === "value") {
      if (candidate.scope === "element-name" || candidate.scope === "attribute-name") {
        throw new Error(`Cannot clear a ${candidate.scope}; use --target node or --target attribute`);
      }
      edits.push(editForCandidate(candidate, "", matches, "clear value"));
    } else if (target === "attribute") {
      const attribute = findAttribute(candidate);
      if (!attribute) throw new Error(`Match at ${candidate.path} is not inside an attribute`);
      edits.push({
        start: attribute.deleteSpan.start,
        end: attribute.deleteSpan.end,
        replacement: "",
        reason: `delete attribute ${attribute.name}`,
        matchIds: matches.map((match) => match.id)
      });
    } else if (target === "node") {
      const element = findContainingElement(candidate);
      if (!element) throw new Error(`Match at ${candidate.path} is not inside an element`);
      edits.push({
        start: element.span.start,
        end: element.span.end,
        replacement: "",
        reason: `delete node ${element.name}`,
        matchIds: matches.map((match) => match.id)
      });
    } else {
      const element = findContainingElement(candidate);
      if (!element) throw new Error(`Match at ${candidate.path} is not inside an element`);
      if (element.selfClosing || !element.closeTagSpan) {
        edits.push({
          start: element.span.start,
          end: element.span.end,
          replacement: "",
          reason: `unwrap empty node ${element.name}`,
          matchIds: matches.map((match) => match.id)
        });
      } else {
        edits.push(
          {
            start: element.startTagSpan.start,
            end: element.startTagSpan.end,
            replacement: "",
            reason: `unwrap opening tag ${element.name}`,
            matchIds: matches.map((match) => match.id)
          },
          {
            start: element.closeTagSpan.start,
            end: element.closeTagSpan.end,
            replacement: "",
            reason: `unwrap closing tag ${element.name}`,
            matchIds: matches.map((match) => match.id)
          }
        );
      }
    }
  }
  return buildFileChange(result, normalizeEdits(edits));
}

function buildFileChange(result: FileSearchResult, edits: TextEdit[]): FileChange | undefined {
  const document = result.document;
  if (!document || edits.length === 0) return undefined;
  const normalized = normalizeEdits(edits);
  const updatedSource = applyTextEdits(document.source, normalized);
  parseXmlSource(result.file, updatedSource);
  return {
    file: result.file,
    originalHash: sha256(document.originalBytes),
    originalSource: document.source,
    updatedSource,
    encoding: document.encoding,
    edits: normalized,
    diff: createTwoFilesPatch(result.file, result.file, document.source, updatedSource, "before", "after", {
      context: 3
    })
  };
}

function replaceOccurrences(value: string, matches: SearchMatch[], replacement: string): string {
  let output = value;
  const ordered = [...matches].sort((left, right) => right.startInValue - left.startInValue);
  for (const match of ordered) {
    const expanded = expandReplacement(replacement, match);
    output = output.slice(0, match.startInValue) + expanded + output.slice(match.endInValue);
  }
  return output;
}

function expandReplacement(template: string, match: SearchMatch): string {
  return template.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (token, key: string) => {
    if (key === "$") return "$";
    if (key === "&") return match.match;
    if (/^\d+$/.test(key)) return match.captures[Number(key) - 1] ?? "";
    if (key.startsWith("<")) return match.groups[key.slice(1, -1)] ?? "";
    return token;
  });
}

function encodeCandidateValue(candidate: Candidate, value: string): string {
  if (candidate.scope === "attribute-value" && candidate.node.kind === "attribute") {
    return encodeXmlAttributeValue(value, candidate.node.quote);
  }
  if (candidate.scope === "text") return encodeXmlTextValue(value);
  if (candidate.scope === "cdata") return value.replaceAll("]]>", "]]]]><![CDATA[>");
  if (candidate.scope === "comment") {
    if (value.includes("--") || value.endsWith("-")) throw new Error("Replacement would create an invalid XML comment");
  }
  return value;
}

function editForCandidate(candidate: Candidate, replacement: string, matches: SearchMatch[], reason: string): TextEdit {
  return {
    start: candidate.span.start,
    end: candidate.span.end,
    replacement,
    reason: `${reason} at ${candidate.path}`,
    matchIds: matches.map((match) => match.id)
  };
}

function findAttribute(candidate: Candidate): XmlAttribute | undefined {
  if (candidate.node.kind === "attribute") return candidate.node;
  return undefined;
}

function findContainingElement(candidate: Candidate): XmlElementNode | undefined {
  if (candidate.node.kind === "element") return candidate.node;
  if (candidate.node.kind === "attribute") return candidate.node.parent;
  let parent = "parent" in candidate.node ? candidate.node.parent : undefined;
  while (parent && parent.kind !== "element") parent = parent.parent;
  return parent?.kind === "element" ? parent : undefined;
}

function groupMatchesByCandidate(matches: SearchMatch[]): Map<string, SearchMatch[]> {
  const grouped = new Map<string, SearchMatch[]>();
  for (const match of matches) {
    const existing = grouped.get(match.candidateId) ?? [];
    existing.push(match);
    grouped.set(match.candidateId, existing);
  }
  return grouped;
}

export function normalizeEdits(edits: TextEdit[]): TextEdit[] {
  const unique = new Map<string, TextEdit>();
  for (const edit of edits) unique.set(`${edit.start}:${edit.end}:${edit.replacement}`, edit);
  const ordered = [...unique.values()].sort((left, right) => left.start - right.start || right.end - left.end);
  const output: TextEdit[] = [];
  for (const edit of ordered) {
    const containing = output.find((existing) => existing.start <= edit.start && existing.end >= edit.end);
    if (containing) {
      if (
        containing.start === edit.start &&
        containing.end === edit.end &&
        containing.replacement !== edit.replacement
      ) {
        throw new Error(`Conflicting edits at offsets ${edit.start}-${edit.end}`);
      }
      continue;
    }
    const overlap = output.find((existing) => existing.end > edit.start);
    if (overlap)
      throw new Error(`Overlapping edits at offsets ${overlap.start}-${overlap.end} and ${edit.start}-${edit.end}`);
    output.push(edit);
  }
  return output;
}

export function applyTextEdits(source: string, edits: TextEdit[]): string {
  let output = source;
  for (const edit of [...edits].sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  return output;
}

function finalizePlan(
  action: ChangePlan["action"],
  files: FileChange[],
  matches: number,
  extra: Pick<ChangePlan, "replacement"> | Pick<ChangePlan, "deleteTarget">
): ChangePlan {
  const createdAt = new Date().toISOString();
  const id = createHash("sha256")
    .update(
      JSON.stringify({
        action,
        files: files.map(({ file, originalHash, edits }) => ({ file, originalHash, edits })),
        extra
      })
    )
    .digest("hex")
    .slice(0, 20);
  return { version: 1, id, createdAt, action, files, matches, ...extra };
}

export function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function assertMutationInputIsClean(response: SearchResponse): void {
  const errors = response.results.filter((result) => result.error);
  if (errors.length > 0) {
    throw new Error(
      `Cannot create a mutation plan because ${errors.length} XML file(s) failed to parse; fix or exclude them first`
    );
  }
}
