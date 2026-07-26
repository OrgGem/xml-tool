import { Box, render, Text, useApp, useInput } from "ink";
import type React from "react";
import { useMemo, useState } from "react";
import { applyChangePlan } from "../core/changes/apply.js";
import { createDeletePlan, createReplacePlan } from "../core/changes/plan.js";
import type { ChangePlan, SearchResponse } from "../core/model.js";
import { searchXml } from "../core/search.js";

type Phase = "query" | "searching" | "results" | "replacement" | "plan" | "applying";

export async function runTui(paths: string[]): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("TUI requires an interactive terminal");
  const instance = render(<XmlToolTui paths={paths} />);
  await instance.waitUntilExit();
}

export function XmlToolTui({ paths }: { paths: string[] }): React.JSX.Element {
  const { exit } = useApp();
  const [phase, setPhase] = useState<Phase>("query");
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [regex, setRegex] = useState(false);
  const [response, setResponse] = useState<SearchResponse>();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<ChangePlan>();
  const [message, setMessage] = useState("");

  const matches = useMemo(() => response?.results.flatMap((result) => result.matches) ?? [], [response]);
  const current = matches[selectedIndex];

  const startSearch = async (): Promise<void> => {
    if (!pattern) return;
    setPhase("searching");
    setMessage("");
    try {
      const result = await searchXml(
        {
          paths,
          pattern,
          mode: regex ? "regex" : "literal",
          scopes: ["text", "attribute-value", "element-name", "attribute-name"],
          maxResults: 2_000
        },
        {
          onProgress(event) {
            if (event.phase === "discovering") setMessage("Discovering XML files…");
            else if (event.phase === "discovered") setMessage(`Found ${event.totalFiles} XML file(s)…`);
            else if (event.phase === "processing")
              setMessage(
                `${event.processedFiles}/${event.totalFiles} files (${((event.processedFiles / Math.max(1, event.totalFiles)) * 100).toFixed(1)}%) · ${event.matches} matches · ${event.errors} errors`
              );
          }
        }
      );
      setResponse(result);
      setSelectedIndex(0);
      setSelectedIds(new Set(result.results.flatMap((item) => item.matches.map((match) => match.id))));
      setPhase("results");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      setPhase("query");
    }
  };

  useInput((input, key) => {
    if (input === "q" && phase !== "query" && phase !== "replacement") {
      exit();
      return;
    }
    if (key.escape) {
      if (phase === "query") exit();
      else setPhase(response ? "results" : "query");
      return;
    }
    if (phase === "query") {
      if (key.return) void startSearch();
      else if (key.tab) setRegex((value) => !value);
      else if (key.backspace || key.delete) setPattern((value) => value.slice(0, -1));
      else if (!key.ctrl && !key.meta && input) setPattern((value) => value + input);
      return;
    }
    if (phase === "results") {
      if (key.upArrow) setSelectedIndex((value) => Math.max(0, value - 1));
      else if (key.downArrow) setSelectedIndex((value) => Math.min(matches.length - 1, value + 1));
      else if (input === " ") {
        if (!current) return;
        setSelectedIds((value) => {
          const next = new Set(value);
          if (next.has(current.id)) next.delete(current.id);
          else next.add(current.id);
          return next;
        });
      } else if (input === "r" && selectedIds.size > 0) {
        setReplacement("");
        setPhase("replacement");
      } else if (input === "d" && response && selectedIds.size > 0) {
        try {
          setPlan(createDeletePlan(filterResponse(response, selectedIds), "node"));
          setPhase("plan");
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error));
        }
      } else if (input === "/") {
        setPattern("");
        setResponse(undefined);
        setPhase("query");
      }
      return;
    }
    if (phase === "replacement") {
      if (key.return && response) {
        try {
          setPlan(createReplacePlan(filterResponse(response, selectedIds), replacement));
          setPhase("plan");
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error));
          setPhase("results");
        }
      } else if (key.backspace || key.delete) setReplacement((value) => value.slice(0, -1));
      else if (!key.ctrl && !key.meta && input) setReplacement((value) => value + input);
      return;
    }
    if (phase === "plan" && input === "a" && plan) {
      setPhase("applying");
      void applyChangePlan(plan, { backup: true }).then((report) => {
        setMessage(`${report.applied} applied, ${report.conflicts} conflict(s), ${report.errors} error(s)`);
        setPhase("results");
      });
    } else if (phase === "plan" && input === "b") {
      setPhase("results");
    }
  });

  if (phase === "query" || phase === "searching") {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        <Text bold color="cyan">
          xmltool
        </Text>
        <Text dimColor>{paths.join(", ")}</Text>
        <Text>
          Mode: <Text color="yellow">{regex ? "JavaScript regex" : "literal"}</Text> (Tab toggles)
        </Text>
        <Text>
          Search: <Text color="green">{pattern}</Text>
          <Text inverse> </Text>
        </Text>
        <Text dimColor>{phase === "searching" ? "Searching…" : "Enter search · Esc quit"}</Text>
        {message ? <Text color="red">{message}</Text> : null}
      </Box>
    );
  }

  if (phase === "replacement") {
    return (
      <Box flexDirection="column" borderStyle="round" paddingX={1}>
        <Text bold>Replace {selectedIds.size} selected match(es)</Text>
        <Text>
          With: <Text color="green">{replacement}</Text>
          <Text inverse> </Text>
        </Text>
        <Text dimColor>Enter preview · Esc cancel</Text>
      </Box>
    );
  }

  if (phase === "plan" || phase === "applying") {
    const diff =
      plan?.files
        .map((file) => file.diff)
        .join("\n")
        .slice(0, 12_000) ?? "No changes";
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
        <Text bold>Change plan {plan?.id}</Text>
        <Text>{diff}</Text>
        <Text dimColor>{phase === "applying" ? "Applying…" : "a apply with backup · b back · q quit"}</Text>
      </Box>
    );
  }

  const files = response?.results.filter((result) => result.matches.length > 0) ?? [];
  const visible = matches.slice(Math.max(0, selectedIndex - 6), selectedIndex + 7);
  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor="cyan" paddingX={1}>
        <Text bold color="cyan">
          xmltool
        </Text>
        <Text>
          {" "}
          {matches.length} matches · {selectedIds.size} selected · {response?.summary.errors ?? 0} errors
        </Text>
      </Box>
      <Box>
        <Box width="25%" minWidth={20} flexDirection="column" borderStyle="round" paddingX={1}>
          <Text bold>Files</Text>
          {files.slice(0, 14).map((file) => (
            <Text key={file.file}>
              {file.matches.length} {file.file.split(/[\\/]/).at(-1)}
            </Text>
          ))}
        </Box>
        <Box width="37%" minWidth={30} flexDirection="column" borderStyle="round" paddingX={1}>
          <Text bold>Matches</Text>
          {visible.map((match) => (
            <Text key={match.id} {...(match === current ? { color: "cyan" as const } : {})}>
              {match === current ? ">" : " "}
              {selectedIds.has(match.id) ? "[x]" : "[ ]"} {match.line}:{match.column} {match.path}
            </Text>
          ))}
        </Box>
        <Box width="38%" minWidth={30} flexDirection="column" borderStyle="round" paddingX={1}>
          <Text bold>Context</Text>
          <Text color="yellow">{current?.file}</Text>
          <Text dimColor>
            {current?.scope} {current?.path}
          </Text>
          <Text wrap="wrap">{current?.context ?? "No matches"}</Text>
          {message ? <Text color="green">{message}</Text> : null}
        </Box>
      </Box>
      <Text dimColor>↑↓ navigate · Space select · r replace · d delete node · / new search · q quit</Text>
    </Box>
  );
}

function filterResponse(response: SearchResponse, selectedIds: Set<string>): SearchResponse {
  const results = response.results.map((result) => ({
    ...result,
    matches: result.matches.filter((match) => selectedIds.has(match.id))
  }));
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
