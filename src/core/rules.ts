import { readFile } from "node:fs/promises";
import path from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import YAML from "yaml";
import { createDeletePlan, createReplacePlan } from "./changes/plan.js";
import type {
  Candidate,
  ChangePlan,
  DeleteTarget,
  SearchExecutionOptions,
  SearchRequest,
  SearchResponse,
  SearchScope,
  XmlElementNode
} from "./model.js";
import { collectCandidates } from "./query/candidates.js";
import { matchCandidates } from "./query/matcher.js";
import { selectSourceNodes } from "./query/xpath.js";
import { searchXml } from "./search.js";

export interface RuleDocument {
  version: 1;
  paths?: string[];
  include?: string[];
  exclude?: string[];
  select: {
    pattern: string;
    mode?: "literal" | "regex";
    flags?: string;
    ignoreCase?: boolean;
    wholeWord?: boolean;
    scopes: SearchScope[];
    xpath?: string;
    namespaces?: Record<string, string>;
  };
  where?: RuleCondition;
  action?: { type: "search" } | { type: "replace"; with: string } | { type: "delete"; target?: DeleteTarget };
}

export type RuleCondition = { all: RuleCondition[] } | { any: RuleCondition[] } | { not: RuleCondition } | RuleLeaf;

export interface RuleLeaf {
  scope: SearchScope | SearchScope[];
  attribute?: string;
  element?: string;
  keyword?: string;
  equals?: string;
  regex?: string;
  flags?: string;
  ignoreCase?: boolean;
}

export interface RuleExecution {
  rule: RuleDocument;
  response: SearchResponse;
  plan?: ChangePlan;
}

export async function loadRuleFile(file: string): Promise<RuleDocument> {
  const absolute = path.resolve(file);
  const raw = await readFile(absolute, "utf8");
  const value = absolute.toLowerCase().endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw);
  await validateRule(value);
  return value as RuleDocument;
}

export async function executeRule(rule: RuleDocument, execution: SearchExecutionOptions = {}): Promise<RuleExecution> {
  const request: SearchRequest = {
    paths: rule.paths?.length ? rule.paths : [process.cwd()],
    pattern: rule.select.pattern,
    mode: rule.select.mode ?? "literal",
    scopes: rule.select.scopes,
    ...(rule.select.flags ? { flags: rule.select.flags } : {}),
    ...(rule.select.ignoreCase !== undefined ? { ignoreCase: rule.select.ignoreCase } : {}),
    ...(rule.select.wholeWord !== undefined ? { wholeWord: rule.select.wholeWord } : {}),
    ...(rule.select.xpath ? { xpath: rule.select.xpath } : {}),
    ...(rule.select.namespaces ? { namespaces: rule.select.namespaces } : {}),
    ...(rule.include ? { includes: rule.include } : {}),
    ...(rule.exclude ? { excludes: rule.exclude } : {})
  };
  let response = await searchXml(request, execution);
  if (rule.where) response = await filterResponse(response, rule.where, rule.select.xpath, rule.select.namespaces);

  const action = rule.action ?? { type: "search" as const };
  if (action.type === "replace") return { rule, response, plan: createReplacePlan(response, action.with) };
  if (action.type === "delete") return { rule, response, plan: createDeletePlan(response, action.target ?? "node") };
  return { rule, response };
}

async function filterResponse(
  response: SearchResponse,
  condition: RuleCondition,
  xpath?: string,
  namespaces?: Record<string, string>
): Promise<SearchResponse> {
  const results = [];
  for (const result of response.results) {
    if (!result.document) {
      results.push(result);
      continue;
    }
    const cache = new Map<string, Candidate[]>();
    const selected = xpath ? selectSourceNodes(result.document, xpath, namespaces) : undefined;
    const matches = [];
    for (const match of result.matches) {
      const anchor = selected
        ? selectedAnchor(match.candidate, selected, result.document.root)
        : (containingElement(match.candidate) ?? result.document.root);
      if (await evaluateCondition(condition, result.document, anchor, cache)) matches.push(match);
    }
    results.push({ ...result, matches });
  }
  return {
    ...response,
    results,
    summary: {
      ...response.summary,
      matches: results.reduce((sum, result) => sum + result.matches.length, 0),
      filesMatched: results.filter((result) => result.matches.length > 0).length
    }
  };
}

function selectedAnchor(
  candidate: Candidate,
  selected: Set<ReturnType<typeof collectCandidates>[number]["node"]>,
  root: XmlElementNode
): XmlElementNode {
  let current = candidate.node.kind === "attribute" ? candidate.node.parent : candidate.node;
  while (current) {
    if (selected.has(current) && current.kind === "element") return current;
    if (!("parent" in current) || !current.parent) break;
    current = current.parent;
  }
  return containingElement(candidate) ?? root;
}

async function evaluateCondition(
  condition: RuleCondition,
  document: NonNullable<SearchResponse["results"][number]["document"]>,
  anchor: XmlElementNode,
  cache: Map<string, Candidate[]>
): Promise<boolean> {
  if ("all" in condition) {
    for (const child of condition.all) if (!(await evaluateCondition(child, document, anchor, cache))) return false;
    return true;
  }
  if ("any" in condition) {
    for (const child of condition.any) if (await evaluateCondition(child, document, anchor, cache)) return true;
    return false;
  }
  if ("not" in condition) return !(await evaluateCondition(condition.not, document, anchor, cache));

  const scopes = Array.isArray(condition.scope) ? condition.scope : [condition.scope];
  const cacheKey = scopes.join(",");
  let candidates = cache.get(cacheKey);
  if (!candidates) {
    candidates = collectCandidates(document, scopes);
    cache.set(cacheKey, candidates);
  }
  candidates = candidates.filter((candidate) => isInside(candidate, anchor) && nameMatches(candidate, condition));
  if (condition.equals !== undefined) {
    const expected = condition.ignoreCase ? condition.equals.toLocaleLowerCase() : condition.equals;
    return candidates.some(
      (candidate) => (condition.ignoreCase ? candidate.value.toLocaleLowerCase() : candidate.value) === expected
    );
  }
  const pattern = condition.regex ?? condition.keyword;
  if (pattern === undefined) return candidates.length > 0;
  const matches = await matchCandidates(
    candidates,
    {
      paths: [],
      pattern,
      mode: condition.regex !== undefined ? "regex" : "literal",
      scopes,
      ...(condition.flags ? { flags: condition.flags } : {}),
      ...(condition.ignoreCase !== undefined ? { ignoreCase: condition.ignoreCase } : {})
    },
    1
  );
  return matches.length > 0;
}

function containingElement(candidate: Candidate): XmlElementNode | undefined {
  if (candidate.node.kind === "element") return candidate.node;
  if (candidate.node.kind === "attribute") return candidate.node.parent;
  let parent = "parent" in candidate.node ? candidate.node.parent : undefined;
  while (parent && parent.kind !== "element") parent = parent.parent;
  return parent?.kind === "element" ? parent : undefined;
}

function isInside(candidate: Candidate, anchor: XmlElementNode): boolean {
  if (candidate.node === anchor) return true;
  let parent =
    candidate.node.kind === "attribute"
      ? candidate.node.parent
      : "parent" in candidate.node
        ? candidate.node.parent
        : undefined;
  while (parent) {
    if (parent === anchor) return true;
    parent = parent.parent;
  }
  return false;
}

function nameMatches(candidate: Candidate, leaf: RuleLeaf): boolean {
  if (leaf.attribute !== undefined)
    return candidate.node.kind === "attribute" && candidate.node.name === leaf.attribute;
  if (leaf.element !== undefined) {
    const element = containingElement(candidate);
    return element?.name === leaf.element;
  }
  return true;
}

async function validateRule(value: unknown): Promise<void> {
  const schema = JSON.parse(await readFile(new URL("../../schemas/rule.schema.json", import.meta.url), "utf8"));
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  if (!validate(value)) {
    const details = validate.errors
      ?.map((error: ErrorObject) => `${error.instancePath || "/"} ${error.message}`)
      .join("; ");
    throw new Error(`Invalid rule file: ${details ?? "schema validation failed"}`);
  }
  if (!value || typeof value !== "object") throw new Error("Rule file must contain an object");
  const rule = value as Partial<RuleDocument>;
  if (rule.version !== 1) throw new Error("Rule file version must be 1");
  if (!rule.select || typeof rule.select.pattern !== "string" || !Array.isArray(rule.select.scopes)) {
    throw new Error("Rule file requires select.pattern and select.scopes");
  }
  if (rule.action?.type === "replace" && typeof rule.action.with !== "string") {
    throw new Error("Replace action requires a 'with' string");
  }
}
