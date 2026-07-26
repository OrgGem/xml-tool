import type { XmlEncoding } from "../model.js";

export interface DecodedXml {
  source: string;
  encoding: XmlEncoding;
}

export function decodeXmlBuffer(buffer: Buffer): DecodedXml {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { source: buffer.subarray(3).toString("utf8"), encoding: "utf8-bom" };
  }

  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { source: new TextDecoder("utf-16le").decode(buffer.subarray(2)), encoding: "utf16le" };
  }

  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { source: new TextDecoder("utf-16be").decode(buffer.subarray(2)), encoding: "utf16be" };
  }

  const source = buffer.toString("utf8");
  const declaration = /^\s*<\?xml\s+[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(source);
  if (declaration) {
    const declared = declaration[1]?.toLowerCase().replace(/[_-]/g, "");
    if (declared && declared !== "utf8" && declared !== "usascii") {
      throw new Error(`Unsupported XML encoding without BOM: ${declaration[1]}`);
    }
  }
  return { source, encoding: "utf8" };
}

export function encodeXmlText(source: string, encoding: XmlEncoding): Buffer {
  if (encoding === "utf8") return Buffer.from(source, "utf8");
  if (encoding === "utf8-bom") return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(source, "utf8")]);
  if (encoding === "utf16le") {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(source, "utf16le")]);
  }

  const le = Buffer.from(source, "utf16le");
  for (let index = 0; index + 1 < le.length; index += 2) {
    const first = le[index] as number;
    le[index] = le[index + 1] as number;
    le[index + 1] = first;
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), le]);
}
