#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import { applyChangePlan } from "../core/changes/apply.js";
import { createDeletePlan, createReplacePlan } from "../core/changes/plan.js";
import type { ChangePlan, DeleteTarget, SearchProgressEvent } from "../core/model.js";
import { executeRule, loadRuleFile } from "../core/rules.js";
import { searchXml } from "../core/search.js";
import { validateXmlFiles } from "../core/validate.js";
import { renderApplyHuman, renderPlanHuman, renderSearchHuman } from "../outputs/human.js";
import { searchAsNdjson, serializableApplyReport, serializablePlan, serializableSearch } from "../outputs/serialize.js";
import { VERSION } from "../version.js";
import { collect, parseOutput, type SearchCliOptions, toSearchRequest } from "./options.js";
import { CliSearchProgress, parseProgressMode } from "./progress.js";

const program = new Command();
program
  .name("xmltool")
  .description("Lossless XML search, replace, and delete tool for humans and agents")
  .version(VERSION)
  .showSuggestionAfterError()
  .showHelpAfterError();

addSearchOptions(program.command("search").description("Search XML-aware content without changing files")).action(
  async (paths: string[], options: SearchCliOptions) => {
    const response = await searchWithProgress(paths, options);
    printSearch(response, parseOutput(options.output), colorEnabled(options));
    process.exitCode = response.summary.errors > 0 ? 3 : response.summary.matches === 0 ? 1 : 0;
  }
);

addSearchOptions(program.command("replace").description("Preview or apply replacements"))
  .requiredOption("--with <replacement>", "replacement; supports $1, $&, $<name>, and $$")
  .option("--apply", "write the previewed change plan", false)
  .option("--save-plan <file>", "save the change plan as JSON")
  .option("--no-backup", "do not create durable backup files")
  .option("--backup-dir <directory>", "write backups to a directory")
  .action(async (paths: string[], options: SearchCliOptions & MutationCliOptions & { with: string }) => {
    const response = await searchWithProgress(paths, options);
    const plan = createReplacePlan(response, options.with);
    await handlePlan(plan, options);
  });

addSearchOptions(program.command("delete").description("Preview or apply explicit XML deletion"))
  .option("--target <target>", "match, value, attribute, node, or unwrap", "node")
  .option("--apply", "write the previewed change plan", false)
  .option("--save-plan <file>", "save the change plan as JSON")
  .option("--no-backup", "do not create durable backup files")
  .option("--backup-dir <directory>", "write backups to a directory")
  .action(async (paths: string[], options: SearchCliOptions & MutationCliOptions & { target: string }) => {
    const target = parseDeleteTarget(options.target);
    const response = await searchWithProgress(paths, options);
    const plan = createDeletePlan(response, target);
    await handlePlan(plan, options);
  });

program
  .command("run")
  .description("Run a structured YAML or JSON query rule")
  .argument("<rule-file>")
  .option("--apply", "apply a replace/delete rule", false)
  .option("--save-plan <file>", "save a mutation plan as JSON")
  .option("--no-backup", "do not create durable backup files")
  .option("--backup-dir <directory>", "write backups to a directory")
  .option("--output <format>", "human, json, or ndjson", "human")
  .option("--no-color", "disable ANSI colors")
  .option("--progress <mode>", "progress display: auto, always, or never", "auto")
  .option("--progress-interval <ms>", "progress refresh interval", "100")
  .action(async (ruleFile: string, options: MutationCliOptions) => {
    const execution = await withCliProgress(options, async (onProgress) =>
      executeRule(await loadRuleFile(ruleFile), { onProgress })
    );
    if (execution.plan) await handlePlan(execution.plan, options);
    else {
      printSearch(execution.response, parseOutput(options.output), colorEnabled(options));
      process.exitCode = execution.response.summary.errors > 0 ? 3 : execution.response.summary.matches === 0 ? 1 : 0;
    }
  });

program
  .command("apply")
  .description("Apply a previously saved and hash-protected change plan")
  .argument("<plan-file>")
  .option("--no-backup", "do not create durable backup files")
  .option("--backup-dir <directory>", "write backups to a directory")
  .option("--output <format>", "human or json", "human")
  .option("--no-color", "disable ANSI colors")
  .action(async (planFile: string, options: ApplyCliOptions) => {
    const plan = parsePlan(JSON.parse(await readFile(path.resolve(planFile), "utf8")));
    const report = await applyChangePlan(plan, {
      backup: options.backup,
      ...(options.backupDir ? { backupDirectory: options.backupDir } : {})
    });
    if (options.output === "json") printJson(serializableApplyReport(report));
    else process.stdout.write(`${renderApplyHuman(report, colorEnabled(options))}\n`);
    process.exitCode = report.conflicts > 0 ? 4 : report.errors > 0 ? 3 : 0;
  });

program
  .command("validate")
  .description("Validate XML files discovered under one or more paths")
  .argument("[paths...]", "files or directories", [])
  .option("--output <format>", "human or json", "human")
  .option("--no-content-detect", "only inspect known XML extensions")
  .action(async (paths: string[], options: { output: string; contentDetect: boolean }) => {
    const results = await validateXmlFiles(paths.length ? paths : [process.cwd()], {
      contentDetect: options.contentDetect
    });
    if (options.output === "json")
      printJson({ results, summary: { files: results.length, invalid: results.filter((item) => !item.valid).length } });
    else {
      for (const result of results)
        process.stdout.write(
          `${result.valid ? "ok" : "error"} ${result.file}${result.error ? `: ${result.error}` : ""}\n`
        );
    }
    process.exitCode = results.some((result) => !result.valid) ? 3 : 0;
  });

program
  .command("capabilities")
  .description("Describe machine-consumable commands and safety behavior")
  .option("--output <format>", "json or human", "json")
  .action((options: { output: string }) => {
    const capabilities = {
      name: "xmltool",
      version: VERSION,
      platform: "win32",
      commands: ["search", "replace", "delete", "run", "apply", "validate", "tui", "mcp"],
      searchModes: ["literal", "regex", "xpath"],
      scopes: ["element-name", "attribute-name", "attribute-value", "text", "cdata", "comment", "raw"],
      outputs: ["human", "json", "ndjson"],
      progress: ["auto", "always", "never"],
      progressMetrics: [
        "checkedFiles",
        "acceptedXmlFiles",
        "processedFiles",
        "percentage",
        "matches",
        "errors",
        "rate",
        "eta"
      ],
      mutationSafety: [
        "preview-by-default",
        "sha256-precondition",
        "XML-validation",
        "atomic-write",
        "backup",
        "rollback"
      ]
    };
    if (options.output === "human") process.stdout.write(`${JSON.stringify(capabilities, null, 2)}\n`);
    else printJson(capabilities);
  });

program
  .command("schema")
  .description("Print a machine-readable JSON Schema")
  .argument("[name]", "schema name", "rule")
  .action(async (name: string) => {
    if (name !== "rule") throw new Error(`Unknown schema: ${name}`);
    process.stdout.write(await readFile(new URL("../../schemas/rule.schema.json", import.meta.url), "utf8"));
    process.stdout.write("\n");
  });

program
  .command("tui")
  .description("Open the interactive terminal UI")
  .argument("[paths...]", "files or directories", [])
  .action(async (paths: string[]) => {
    const { runTui } = await import("../tui/app.js");
    await runTui(paths.length ? paths : [process.cwd()]);
  });

program
  .command("mcp")
  .description("Serve XML tools over MCP stdio")
  .action(async () => {
    const { runMcpServer } = await import("../mcp/server.js");
    await runMcpServer();
  });

program.parseAsync().catch((error: unknown) => {
  process.stderr.write(`xmltool: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
});

interface MutationCliOptions {
  apply: boolean;
  savePlan?: string;
  backup: boolean;
  backupDir?: string;
  output?: string;
  color?: boolean;
  progress?: string;
  progressInterval?: string;
}

interface ApplyCliOptions {
  backup: boolean;
  backupDir?: string;
  output: string;
  color?: boolean;
}

function addSearchOptions(command: Command): Command {
  return command
    .argument("[paths...]", "files, directories, or glob patterns", [])
    .requiredOption("-p, --pattern <pattern>", "literal or regular expression")
    .option("--regex", "interpret pattern as a JavaScript regular expression", false)
    .option("--flags <flags>", "JavaScript regex flags", "u")
    .option("-i, --ignore-case", "case-insensitive matching", false)
    .option("-w, --whole-word", "require word boundaries", false)
    .option("--scope <scopes>", "comma-separated XML scopes", "text,attribute-value")
    .option("--xpath <expression>", "XPath 3.1 selector")
    .option("--namespace <prefix=uri>", "XPath namespace mapping; repeatable", collect, [])
    .option("--include <glob>", "include glob; repeatable", collect, [])
    .option("--exclude <glob>", "exclude glob; repeatable", collect, [])
    .option("--no-content-detect", "only inspect known XML extensions")
    .option("--no-gitignore", "do not respect a root .gitignore")
    .option("--follow-symlinks", "follow symbolic links", false)
    .option("--max-file-size <bytes>", "maximum file size", String(64 * 1024 * 1024))
    .option("--max-results <count>", "maximum number of matches", "10000")
    .option("--concurrency <count>", "parallel files", "4")
    .option("--regex-timeout <ms>", "regex timeout per file", "2000")
    .option("--output <format>", "human, json, or ndjson", "human")
    .option("--progress <mode>", "progress display: auto, always, or never", "auto")
    .option("--progress-interval <ms>", "progress refresh interval", "100")
    .option("--no-color", "disable ANSI colors");
}

async function searchWithProgress(paths: string[], options: SearchCliOptions) {
  return await withCliProgress(options, (onProgress) => searchXml(toSearchRequest(paths, options), { onProgress }));
}

async function withCliProgress<T>(
  options: { progress?: string; progressInterval?: string },
  task: (onProgress: (event: SearchProgressEvent) => void) => Promise<T>
): Promise<T> {
  const progress = new CliSearchProgress({
    stream: process.stderr,
    mode: parseProgressMode(options.progress),
    intervalMs: parseProgressInterval(options.progressInterval)
  });
  try {
    return await task((event) => progress.update(event));
  } catch (error) {
    progress.fail(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    progress.stop();
  }
}

function parseProgressInterval(value: string | undefined): number {
  const interval = Number.parseInt(value ?? "100", 10);
  if (!Number.isSafeInteger(interval) || interval < 16) throw new Error("--progress-interval must be at least 16ms");
  return interval;
}

async function handlePlan(plan: ChangePlan, options: MutationCliOptions): Promise<void> {
  if (options.savePlan)
    await writeFile(path.resolve(options.savePlan), `${JSON.stringify(serializablePlan(plan), null, 2)}\n`, "utf8");
  const output = parseOutput(options.output);
  if (!options.apply) {
    if (output === "human") process.stdout.write(`${renderPlanHuman(plan, colorEnabled(options))}\n`);
    else printJson(serializablePlan(plan));
    process.exitCode = plan.files.length === 0 ? 1 : 0;
    return;
  }
  const report = await applyChangePlan(plan, {
    backup: options.backup,
    ...(options.backupDir ? { backupDirectory: options.backupDir } : {})
  });
  if (output === "human") process.stdout.write(`${renderApplyHuman(report, colorEnabled(options))}\n`);
  else printJson(serializableApplyReport(report));
  process.exitCode = report.conflicts > 0 ? 4 : report.errors > 0 ? 3 : 0;
}

function printSearch(
  response: Awaited<ReturnType<typeof searchXml>>,
  output: "human" | "json" | "ndjson",
  color: boolean
): void {
  if (output === "json") printJson(serializableSearch(response));
  else if (output === "ndjson") process.stdout.write(`${searchAsNdjson(response)}\n`);
  else process.stdout.write(`${renderSearchHuman(response, color)}\n`);
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function colorEnabled(options: { color?: boolean }): boolean {
  return options.color !== false && process.stdout.isTTY === true && !process.env.NO_COLOR;
}

function parseDeleteTarget(value: string): DeleteTarget {
  if (value === "match" || value === "value" || value === "attribute" || value === "node" || value === "unwrap")
    return value;
  throw new Error(`Invalid delete target: ${value}`);
}

function parsePlan(value: unknown): ChangePlan {
  if (!value || typeof value !== "object") throw new Error("Invalid plan JSON");
  const plan = value as Partial<ChangePlan>;
  if (
    plan.version !== 1 ||
    !plan.id ||
    !Array.isArray(plan.files) ||
    (plan.action !== "replace" && plan.action !== "delete")
  ) {
    throw new Error("Unsupported or invalid change plan");
  }
  return plan as ChangePlan;
}
