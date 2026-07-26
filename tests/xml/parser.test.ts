import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { encodeXmlText } from "../../src/core/xml/encoding.js";
import { parseXmlBuffer, parseXmlSource, spanText } from "../../src/core/xml/parser.js";

describe("lossless XML parser", () => {
  it("preserves the original source and locates names, attributes, text, comments, and CDATA", () => {
    const source = `<?xml version="1.0"?>\r\n<ns:root xmlns:ns="urn:test" flag='yes'>\r\n  <!-- note -->\r\n  <ns:item id="1">A &amp; B</ns:item>\r\n  <![CDATA[x < y]]>\r\n</ns:root>\r\n`;
    const parsed = parseXmlSource("sample.xaml", source);

    expect(parsed.source).toBe(source);
    expect(parsed.root.name).toBe("ns:root");
    expect(spanText(source, parsed.root.nameSpan)).toBe("ns:root");
    expect(parsed.root.attributes.map((attribute) => attribute.name)).toEqual(["xmlns:ns", "flag"]);
    expect(parsed.root.children.some((node) => node.kind === "comment")).toBe(true);
    expect(parsed.root.children.some((node) => node.kind === "cdata")).toBe(true);
  });

  it.each(["utf8", "utf8-bom", "utf16le", "utf16be"] as const)("round-trips %s bytes without a change", (encoding) => {
    const source = `<?xml version="1.0" encoding="${encoding.startsWith("utf16") ? "UTF-16" : "UTF-8"}"?><root>Tiếng Việt</root>`;
    const bytes = encodeXmlText(source, encoding);
    const parsed = parseXmlBuffer("encoding.xml", bytes);
    expect(encodeXmlText(parsed.source, parsed.encoding)).toEqual(bytes);
  });

  it("rejects mismatched elements", () => {
    expect(() => parseXmlSource("bad.xml", "<root><item></root>")).toThrow();
  });

  it("does not resolve external entities", () => {
    const xml = `<!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///C:/Windows/win.ini">]><root>&xxe;</root>`;
    expect(() => parseXmlSource("xxe.xml", xml)).toThrow();
  });

  it("round-trips generated documents without lexical changes", () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[A-Za-z0-9 ]{0,20}$/), { maxLength: 8 }),
        fc.boolean(),
        (values, crlf) => {
          const newline = crlf ? "\r\n" : "\n";
          const items = values.map((value, index) => `  <item id='${index}'>${value}</item>`).join(newline);
          const source = `<root>${newline}${items}${newline}</root>${newline}`;
          const parsed = parseXmlSource("generated.xml", source);
          expect(parsed.source).toBe(source);
        }
      ),
      { numRuns: 100 }
    );
  });
});
