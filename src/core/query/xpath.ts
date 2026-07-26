import { DOMParser, type Element as XmlDomElement } from "@xmldom/xmldom";
import fontoxpath from "fontoxpath";
import type { ParsedXmlDocument, XmlAttribute, XmlChildNode, XmlDocumentNode, XmlElementNode } from "../model.js";

type SourceReference = XmlChildNode | XmlAttribute | XmlDocumentNode;
const { evaluateXPath, evaluateXPathToNodes } = fontoxpath;

export function selectSourceNodes(
  parsed: ParsedXmlDocument,
  expression: string,
  namespaces: Record<string, string> = {}
): Set<SourceReference> {
  const dom = new DOMParser({
    onError(level, message) {
      if (level !== "warning") throw new Error(message);
    }
  }).parseFromString(parsed.source, "application/xml");
  if (!dom.documentElement) throw new Error("XPath document has no root element");

  const mapping = new WeakMap<object, SourceReference>();
  mapping.set(dom, parsed.document);
  mapElement(dom.documentElement, parsed.root, mapping);

  const selected = evaluateXPathToNodes(expression, dom, null, null, {
    language: evaluateXPath.XPATH_3_1_LANGUAGE,
    namespaceResolver: (prefix) => namespaces[prefix] ?? null
  });
  const result = new Set<SourceReference>();
  for (const node of selected) {
    const mapped = mapping.get(node as object);
    if (mapped) result.add(mapped);
  }
  return result;
}

function mapElement(
  domElement: XmlDomElement,
  sourceElement: XmlElementNode,
  mapping: WeakMap<object, SourceReference>
): void {
  mapping.set(domElement, sourceElement);

  for (let index = 0; index < domElement.attributes.length; index++) {
    const domAttribute = domElement.attributes.item(index);
    if (!domAttribute) continue;
    const sourceAttribute = sourceElement.attributes.find((attribute) => attribute.name === domAttribute.nodeName);
    if (sourceAttribute) mapping.set(domAttribute, sourceAttribute);
  }

  const sourceChildren = [...sourceElement.children];
  let sourceIndex = 0;
  for (let domChild = domElement.firstChild; domChild; domChild = domChild.nextSibling) {
    const expectedKind = domKind(domChild.nodeType);
    if (!expectedKind) continue;
    let sourceChild: XmlChildNode | undefined;
    while (sourceIndex < sourceChildren.length) {
      const candidate = sourceChildren[sourceIndex++];
      if (candidate && candidate.kind === expectedKind) {
        sourceChild = candidate;
        break;
      }
    }
    if (!sourceChild) continue;
    mapping.set(domChild, sourceChild);
    if (sourceChild.kind === "element" && domChild.nodeType === 1) {
      mapElement(domChild as XmlDomElement, sourceChild, mapping);
    }
  }
}

function domKind(nodeType: number): XmlChildNode["kind"] | undefined {
  if (nodeType === 1) return "element";
  if (nodeType === 3) return "text";
  if (nodeType === 4) return "cdata";
  if (nodeType === 7) return "processing-instruction";
  if (nodeType === 8) return "comment";
  if (nodeType === 10) return "doctype";
  return undefined;
}
