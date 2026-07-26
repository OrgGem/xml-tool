import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";
import { applyChangePlan } from "../core/changes/apply.js";
import { createDeletePlan, createReplacePlan } from "../core/changes/plan.js";
import type { ChangePlan, DeleteTarget, SearchRequest, SearchScope } from "../core/model.js";
import { searchXml } from "../core/search.js";
import { validateXmlFiles } from "../core/validate.js";
import { serializableSearch } from "../outputs/serialize.js";
import { VERSION } from "../version.js";

const scopes = z.enum(["element-name", "attribute-name", "attribute-value", "text", "cdata", "comment", "raw"]);
const querySchema = {
  paths: z.array(z.string()).default([process.cwd()]),
  pattern: z.string().min(1),
  mode: z.enum(["literal", "regex"]).default("literal"),
  flags: z.string().default("u"),
  ignoreCase: z.boolean().default(false),
  wholeWord: z.boolean().default(false),
  scopes: z.array(scopes).default(["text", "attribute-value"]),
  xpath: z.string().optional(),
  namespaces: z.record(z.string(), z.string()).optional(),
  includes: z.array(z.string()).optional(),
  excludes: z.array(z.string()).optional(),
  maxResults: z.number().int().positive().max(50_000).default(10_000),
  regexTimeoutMs: z.number().int().positive().max(30_000).default(2_000)
};

export async function runMcpServer(): Promise<void> {
  const server = createMcpServer();
  await server.connect(new StdioServerTransport());
}

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: "xmltool", version: VERSION });
  const plans = new Map<string, ChangePlan>();

  server.registerTool(
    "xml_search",
    {
      description: "Search XML files using literal/JavaScript regex, XML scopes, and optional XPath 3.1",
      inputSchema: querySchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    },
    async (input) => toolResult(serializableSearch(await searchXml(toRequest(input))))
  );

  server.registerTool(
    "xml_preview_replace",
    {
      description: "Create a hash-protected replacement plan and preview diffs without writing files",
      inputSchema: { ...querySchema, replacement: z.string() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    },
    async (input) => {
      const response = await searchXml(toRequest(input));
      const plan = createReplacePlan(response, input.replacement);
      rememberPlan(plans, plan);
      return toolResult(planPreview(plan));
    }
  );

  server.registerTool(
    "xml_preview_delete",
    {
      description: "Create a hash-protected explicit deletion plan without writing files",
      inputSchema: {
        ...querySchema,
        target: z.enum(["match", "value", "attribute", "node", "unwrap"]).default("node")
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    },
    async (input) => {
      const response = await searchXml(toRequest(input));
      const plan = createDeletePlan(response, input.target as DeleteTarget);
      rememberPlan(plans, plan);
      return toolResult(planPreview(plan));
    }
  );

  server.registerTool(
    "xml_apply_plan",
    {
      description: "Apply a previously previewed plan if all source hashes still match",
      inputSchema: {
        planId: z.string().min(1),
        backup: z.boolean().default(true),
        backupDirectory: z.string().optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
    },
    async ({ planId, backup, backupDirectory }) => {
      const plan = plans.get(planId);
      if (!plan) return toolError(`Unknown or expired plan: ${planId}`);
      const report = await applyChangePlan(plan, { backup, ...(backupDirectory ? { backupDirectory } : {}) });
      if (report.applied > 0) plans.delete(planId);
      return toolResult(report);
    }
  );

  server.registerTool(
    "xml_validate",
    {
      description: "Discover and validate XML documents without changing them",
      inputSchema: { paths: z.array(z.string()).default([process.cwd()]), contentDetect: z.boolean().default(true) },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    },
    async ({ paths, contentDetect }) => {
      const results = await validateXmlFiles(paths, { contentDetect });
      return toolResult({
        results,
        summary: { files: results.length, invalid: results.filter((item) => !item.valid).length }
      });
    }
  );

  return server;
}

function toRequest(input: {
  paths: string[];
  pattern: string;
  mode: "literal" | "regex";
  flags: string;
  ignoreCase: boolean;
  wholeWord: boolean;
  scopes: SearchScope[];
  xpath?: string | undefined;
  namespaces?: Record<string, string> | undefined;
  includes?: string[] | undefined;
  excludes?: string[] | undefined;
  maxResults: number;
  regexTimeoutMs: number;
}): SearchRequest {
  return {
    paths: input.paths,
    pattern: input.pattern,
    mode: input.mode,
    flags: input.flags,
    ignoreCase: input.ignoreCase,
    wholeWord: input.wholeWord,
    scopes: input.scopes,
    maxResults: input.maxResults,
    regexTimeoutMs: input.regexTimeoutMs,
    ...(input.xpath ? { xpath: input.xpath } : {}),
    ...(input.namespaces ? { namespaces: input.namespaces } : {}),
    ...(input.includes ? { includes: input.includes } : {}),
    ...(input.excludes ? { excludes: input.excludes } : {})
  };
}

function rememberPlan(plans: Map<string, ChangePlan>, plan: ChangePlan): void {
  plans.set(plan.id, plan);
  while (plans.size > 50) plans.delete(plans.keys().next().value as string);
}

function planPreview(plan: ChangePlan): object {
  return {
    planId: plan.id,
    action: plan.action,
    createdAt: plan.createdAt,
    matches: plan.matches,
    files: plan.files.map((file) => ({
      file: file.file,
      originalHash: file.originalHash,
      edits: file.edits.length,
      diff: file.diff
    }))
  };
}

function toolResult(value: object) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: value as Record<string, unknown>
  };
}

function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}
