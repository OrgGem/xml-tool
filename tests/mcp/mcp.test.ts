import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServer } from "../../src/mcp/server.js";

describe("MCP toolset", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("exposes search/preview/apply tools with a protected plan handoff", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-mcp-"));
    const file = path.join(directory, "sample.xml");
    await writeFile(file, `<root><value>old</value></root>`, "utf8");

    const server = createMcpServer();
    const client = new Client({ name: "xmltool-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      "xml_search",
      "xml_preview_replace",
      "xml_preview_delete",
      "xml_apply_plan",
      "xml_validate"
    ]);

    const preview = await client.callTool({
      name: "xml_preview_replace",
      arguments: { paths: [file], pattern: "old", scopes: ["text"], replacement: "new" }
    });
    const planId = (preview.structuredContent as { planId: string }).planId;
    expect(planId).toHaveLength(20);
    expect(await readFile(file, "utf8")).toContain("old");

    const applied = await client.callTool({
      name: "xml_apply_plan",
      arguments: { planId, backup: false }
    });
    expect((applied.structuredContent as { applied: number }).applied).toBe(1);
    expect(await readFile(file, "utf8")).toContain("new");

    await client.close();
    await server.close();
  });
});
