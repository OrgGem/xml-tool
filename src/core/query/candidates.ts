import type {
  Candidate,
  ParsedXmlDocument,
  SearchScope,
  Span,
  XmlAttribute,
  XmlChildNode,
  XmlDocumentNode,
  XmlElementNode
} from "../model.js";
import { decodeXmlEntitiesWithOffsets } from "../xml/entities.js";
import { selectSourceNodes } from "./xpath.js";

type SourceReference = XmlChildNode | XmlAttribute | XmlDocumentNode;

export function collectCandidates(
  parsed: ParsedXmlDocument,
  scopes: SearchScope[],
  xpath?: string,
  namespaces?: Record<string, string>
): Candidate[] {
  const selected = xpath ? selectSourceNodes(parsed, xpath, namespaces) : undefined;
  const candidates: Candidate[] = [];

  if (scopes.includes("raw")) {
    addCandidate(
      parsed,
      candidates,
      "raw",
      parsed.document.span,
      parsed.source,
      parsed.source,
      parsed.document,
      "/",
      selected
    );
  }
  visitElement(parsed, parsed.root, scopes, selected, candidates);
  return candidates;
}

function visitElement(
  parsed: ParsedXmlDocument,
  element: XmlElementNode,
  scopes: SearchScope[],
  selected: Set<SourceReference> | undefined,
  candidates: Candidate[]
): void {
  if (scopes.includes("element-name")) {
    addCandidate(
      parsed,
      candidates,
      "element-name",
      element.nameSpan,
      element.name,
      element.name,
      element,
      nodePath(element),
      selected
    );
  }
  for (const attribute of element.attributes) {
    if (scopes.includes("attribute-name")) {
      addCandidate(
        parsed,
        candidates,
        "attribute-name",
        attribute.nameSpan,
        attribute.name,
        attribute.name,
        attribute,
        nodePath(attribute),
        selected
      );
    }
    if (scopes.includes("attribute-value")) {
      const raw = parsed.source.slice(attribute.valueSpan.start, attribute.valueSpan.end);
      const decoded = decodeXmlEntitiesWithOffsets(raw);
      addCandidate(
        parsed,
        candidates,
        "attribute-value",
        attribute.valueSpan,
        raw,
        decoded.value,
        attribute,
        nodePath(attribute),
        selected,
        decoded.offsets
      );
    }
  }

  for (const child of element.children) {
    if (child.kind === "element") {
      visitElement(parsed, child, scopes, selected, candidates);
      continue;
    }
    if (child.kind === "text" && scopes.includes("text")) {
      const raw = parsed.source.slice(child.span.start, child.span.end);
      const decoded = decodeXmlEntitiesWithOffsets(raw);
      addCandidate(
        parsed,
        candidates,
        "text",
        child.span,
        raw,
        decoded.value,
        child,
        nodePath(child),
        selected,
        decoded.offsets
      );
    } else if (child.kind === "cdata" && scopes.includes("cdata")) {
      const raw = parsed.source.slice(child.contentSpan.start, child.contentSpan.end);
      addCandidate(parsed, candidates, "cdata", child.contentSpan, raw, raw, child, nodePath(child), selected);
    } else if (child.kind === "comment" && scopes.includes("comment")) {
      const raw = parsed.source.slice(child.contentSpan.start, child.contentSpan.end);
      addCandidate(parsed, candidates, "comment", child.contentSpan, raw, raw, child, nodePath(child), selected);
    }
  }
}

function addCandidate(
  _parsed: ParsedXmlDocument,
  output: Candidate[],
  scope: SearchScope,
  span: Span,
  rawValue: string,
  value: string,
  node: SourceReference,
  path: string,
  selected?: Set<SourceReference>,
  sourceOffsets?: number[]
): void {
  if (selected && !isWithinSelection(node, selected)) return;
  output.push({
    id: `${node.id}:${scope}:${span.start}`,
    scope,
    span,
    rawValue,
    value,
    ...(sourceOffsets ? { sourceOffsets } : {}),
    node,
    path
  });
}

function isWithinSelection(node: SourceReference, selected: Set<SourceReference>): boolean {
  if (selected.has(node)) return true;
  let parent = "parent" in node ? node.parent : undefined;
  while (parent) {
    if (selected.has(parent)) return true;
    parent = parent.parent;
  }
  return false;
}

export function nodePath(node: SourceReference): string {
  if (node.kind === "document") return "/";
  if (node.kind === "attribute") return `${nodePath(node.parent)}/@${node.name}`;
  const parent = node.parent;
  if (!parent) return "/";
  if (node.kind === "element") {
    const siblings = parent.children.filter(
      (child): child is XmlElementNode => child.kind === "element" && child.name === node.name
    );
    const parentPath = nodePath(parent);
    return `${parentPath === "/" ? "" : parentPath}/${node.name}[${siblings.indexOf(node) + 1}]`;
  }
  const siblings = parent.children.filter((child) => child.kind === node.kind);
  return `${nodePath(parent)}/${node.kind}()[${siblings.indexOf(node) + 1}]`;
}
