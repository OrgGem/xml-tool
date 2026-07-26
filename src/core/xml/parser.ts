import { SaxesParser } from "saxes";
import type {
  ParsedXmlDocument,
  Span,
  XmlAttribute,
  XmlCdataNode,
  XmlChildNode,
  XmlCommentNode,
  XmlDoctypeNode,
  XmlDocumentNode,
  XmlElementNode,
  XmlProcessingInstructionNode,
  XmlTextNode
} from "../model.js";
import { decodeXmlBuffer } from "./encoding.js";

export class XmlParseError extends Error {
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(`${message} (offset ${offset})`);
    this.name = "XmlParseError";
    this.offset = offset;
  }
}

export function parseXmlBuffer(path: string, bytes: Buffer): ParsedXmlDocument {
  const decoded = decodeXmlBuffer(bytes);
  const parsed = parseXmlSource(path, decoded.source);
  return { ...parsed, originalBytes: bytes, encoding: decoded.encoding };
}

export function parseXmlSource(path: string, source: string): Omit<ParsedXmlDocument, "originalBytes" | "encoding"> {
  validateWithSaxes(source, path);

  let nextId = 1;
  const nodesById = new Map<number, XmlChildNode | XmlAttribute | XmlDocumentNode>();
  const document: XmlDocumentNode = {
    id: nextId++,
    kind: "document",
    span: { start: 0, end: source.length },
    children: []
  };
  nodesById.set(document.id, document);
  const stack: XmlElementNode[] = [];
  const roots: XmlElementNode[] = [];

  const currentParent = (): XmlDocumentNode | XmlElementNode => stack.at(-1) ?? document;
  const append = (node: XmlChildNode): void => {
    const parent = currentParent();
    node.parent = parent;
    parent.children.push(node);
    nodesById.set(node.id, node);
  };

  let cursor = 0;
  while (cursor < source.length) {
    if (source[cursor] !== "<") {
      const next = source.indexOf("<", cursor);
      const end = next === -1 ? source.length : next;
      if (end > cursor) {
        const node: XmlTextNode = {
          id: nextId++,
          kind: "text",
          span: { start: cursor, end }
        };
        append(node);
      }
      cursor = end;
      continue;
    }

    if (source.startsWith("<!--", cursor)) {
      const endMarker = source.indexOf("-->", cursor + 4);
      if (endMarker === -1) throw new XmlParseError("Unterminated XML comment", cursor);
      const node: XmlCommentNode = {
        id: nextId++,
        kind: "comment",
        span: { start: cursor, end: endMarker + 3 },
        contentSpan: { start: cursor + 4, end: endMarker }
      };
      append(node);
      cursor = endMarker + 3;
      continue;
    }

    if (source.startsWith("<![CDATA[", cursor)) {
      const endMarker = source.indexOf("]]>", cursor + 9);
      if (endMarker === -1) throw new XmlParseError("Unterminated CDATA section", cursor);
      const node: XmlCdataNode = {
        id: nextId++,
        kind: "cdata",
        span: { start: cursor, end: endMarker + 3 },
        contentSpan: { start: cursor + 9, end: endMarker }
      };
      append(node);
      cursor = endMarker + 3;
      continue;
    }

    if (source.startsWith("<?", cursor)) {
      const endMarker = source.indexOf("?>", cursor + 2);
      if (endMarker === -1) throw new XmlParseError("Unterminated processing instruction", cursor);
      const node: XmlProcessingInstructionNode = {
        id: nextId++,
        kind: "processing-instruction",
        span: { start: cursor, end: endMarker + 2 },
        contentSpan: { start: cursor + 2, end: endMarker }
      };
      append(node);
      cursor = endMarker + 2;
      continue;
    }

    if (/^<!DOCTYPE\b/i.test(source.slice(cursor))) {
      const end = findDeclarationEnd(source, cursor + 2);
      const node: XmlDoctypeNode = {
        id: nextId++,
        kind: "doctype",
        span: { start: cursor, end }
      };
      append(node);
      cursor = end;
      continue;
    }

    if (source.startsWith("</", cursor)) {
      const tagEnd = findTagEnd(source, cursor + 2);
      let nameStart = cursor + 2;
      while (isWhitespace(source[nameStart])) nameStart++;
      const nameEnd = scanNameEnd(source, nameStart);
      const name = source.slice(nameStart, nameEnd);
      const remainder = source.slice(nameEnd, tagEnd - 1);
      if (!name || remainder.trim() !== "") throw new XmlParseError("Invalid closing tag", cursor);

      const open = stack.pop();
      if (!open || open.name !== name) {
        throw new XmlParseError(
          `Closing tag </${name}> does not match ${open ? `<${open.name}>` : "any open element"}`,
          cursor
        );
      }
      open.closeNameSpan = { start: nameStart, end: nameEnd };
      open.closeTagSpan = { start: cursor, end: tagEnd };
      open.span.end = tagEnd;
      cursor = tagEnd;
      continue;
    }

    if (source.startsWith("<!", cursor)) {
      throw new XmlParseError("Unsupported or invalid XML declaration", cursor);
    }

    const tagEnd = findTagEnd(source, cursor + 1);
    const innerEnd = tagEnd - 1;
    let nameStart = cursor + 1;
    while (isWhitespace(source[nameStart])) nameStart++;
    const nameEnd = scanNameEnd(source, nameStart);
    const name = source.slice(nameStart, nameEnd);
    if (!name) throw new XmlParseError("Opening tag has no name", cursor);

    let tail = innerEnd - 1;
    while (tail >= nameEnd && isWhitespace(source[tail])) tail--;
    const selfClosing = source[tail] === "/";
    const attributesEnd = selfClosing ? tail : innerEnd;

    const element: XmlElementNode = {
      id: nextId++,
      kind: "element",
      name,
      nameSpan: { start: nameStart, end: nameEnd },
      startTagSpan: { start: cursor, end: tagEnd },
      span: { start: cursor, end: tagEnd },
      attributes: [],
      children: [],
      selfClosing
    };
    append(element);
    if (element.parent?.kind === "document") roots.push(element);
    parseAttributes(source, element, nameEnd, attributesEnd, nodesById, () => nextId++);

    if (!selfClosing) stack.push(element);
    cursor = tagEnd;
  }

  if (stack.length > 0) {
    const open = stack.at(-1) as XmlElementNode;
    throw new XmlParseError(`Element <${open.name}> is not closed`, open.span.start);
  }
  if (roots.length !== 1) throw new XmlParseError(`Expected exactly one root element, found ${roots.length}`, 0);

  return {
    path,
    source,
    document,
    root: roots[0] as XmlElementNode,
    lineStarts: buildLineStarts(source),
    nodesById
  };
}

function parseAttributes(
  source: string,
  element: XmlElementNode,
  start: number,
  end: number,
  nodesById: Map<number, XmlChildNode | XmlAttribute | XmlDocumentNode>,
  allocateId: () => number
): void {
  let cursor = start;
  while (cursor < end) {
    const whitespaceStart = cursor;
    while (cursor < end && isWhitespace(source[cursor])) cursor++;
    if (cursor >= end) return;

    const nameStart = cursor;
    const nameEnd = scanNameEnd(source, nameStart);
    if (nameEnd === nameStart) throw new XmlParseError("Invalid attribute name", cursor);
    const name = source.slice(nameStart, nameEnd);
    cursor = nameEnd;
    while (cursor < end && isWhitespace(source[cursor])) cursor++;
    if (source[cursor] !== "=") throw new XmlParseError(`Attribute ${name} is missing '='`, cursor);
    cursor++;
    while (cursor < end && isWhitespace(source[cursor])) cursor++;
    const quote = source[cursor];
    if (quote !== '"' && quote !== "'") throw new XmlParseError(`Attribute ${name} must use quotes`, cursor);
    const valueStart = ++cursor;
    const valueEnd = source.indexOf(quote, valueStart);
    if (valueEnd === -1 || valueEnd > end) throw new XmlParseError(`Attribute ${name} is not closed`, valueStart);
    cursor = valueEnd + 1;

    const attribute: XmlAttribute = {
      id: allocateId(),
      kind: "attribute",
      name,
      nameSpan: { start: nameStart, end: nameEnd },
      valueSpan: { start: valueStart, end: valueEnd },
      span: { start: nameStart, end: cursor },
      deleteSpan: { start: whitespaceStart, end: cursor },
      quote,
      parent: element
    };
    element.attributes.push(attribute);
    nodesById.set(attribute.id, attribute);
  }
}

function findTagEnd(source: string, start: number): number {
  let quote: '"' | "'" | undefined;
  for (let cursor = start; cursor < source.length; cursor++) {
    const character = source[cursor];
    if (quote) {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return cursor + 1;
    }
  }
  throw new XmlParseError("Unterminated XML tag", start - 1);
}

function findDeclarationEnd(source: string, start: number): number {
  let quote: '"' | "'" | undefined;
  let bracketDepth = 0;
  for (let cursor = start; cursor < source.length; cursor++) {
    const character = source[cursor];
    if (quote) {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") quote = character;
    else if (character === "[") bracketDepth++;
    else if (character === "]") bracketDepth--;
    else if (character === ">" && bracketDepth === 0) return cursor + 1;
  }
  throw new XmlParseError("Unterminated DOCTYPE", start - 2);
}

function scanNameEnd(source: string, start: number): number {
  let cursor = start;
  while (cursor < source.length && !/[\s<>=/"']/u.test(source[cursor] as string)) cursor++;
  return cursor;
}

function isWhitespace(value: string | undefined): boolean {
  return value !== undefined && /\s/u.test(value);
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    if (source[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

function validateWithSaxes(source: string, path: string): void {
  const parser = new SaxesParser({ xmlns: true, fileName: path, position: true });
  let parseError: Error | undefined;
  parser.on("error", (error) => {
    parseError = error;
  });
  try {
    parser.write(source).close();
  } catch (error) {
    parseError = error instanceof Error ? error : new Error(String(error));
  }
  if (parseError) throw parseError;
}

export function offsetToLineColumn(lineStarts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((lineStarts[middle] as number) <= offset) low = middle + 1;
    else high = middle - 1;
  }
  const lineIndex = Math.max(0, high);
  return { line: lineIndex + 1, column: offset - (lineStarts[lineIndex] as number) + 1 };
}

export function spanText(source: string, span: Span): string {
  return source.slice(span.start, span.end);
}
