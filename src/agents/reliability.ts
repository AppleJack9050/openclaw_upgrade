import type { OpenClawConfig } from "../config/config.js";
import type { SessionEntry, SessionPendingMutatingToolFailure } from "../config/sessions/types.js";
import { resolveMemorySearchConfig } from "./memory-search.js";
import { countActiveRunsForSession, listSubagentRunsForRequester } from "./subagent-registry.js";

const SESSION_SNAPSHOT_REQUEST_MAX_CHARS = 240;
const PRIOR_WORK_RECALL_PATTERNS = [
  /\bwhat did (?:we|you)\b/i,
  /\b(?:prior|previous|last)\s+(?:work|session|turn|conversation|decision|todo|task|note|plan)\b/i,
  /\b(?:did|have)\s+(?:we|you)\s+(?:already|previously|before)\b/i,
  /\b(?:history|decisions?|todo|to-do)\b/i,
  /\bwhat(?:'s| is)\s+(?:on\s+)?my\s+todo\b/i,
] as const;

export type AgentSessionSnapshot = {
  requestExcerpt?: string;
  memoryAvailable: boolean;
  activeSubagentSummary?: string;
  unresolvedMutatingToolFailure?: SessionPendingMutatingToolFailure;
};

type LastToolErrorLike = {
  toolName: string;
  meta?: string;
  error?: string;
  mutatingAction?: boolean;
  actionFingerprint?: string;
};

function normalizeSnapshotExcerpt(value: string, maxChars = SESSION_SNAPSHOT_REQUEST_MAX_CHARS) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return undefined;
  }
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}...`;
}

function summarizeSubagentLabel(entry: {
  label?: string;
  task: string;
  childSessionKey: string;
}): string | undefined {
  return normalizeSnapshotExcerpt(
    entry.label?.trim() || entry.task.trim() || entry.childSessionKey.trim(),
    64,
  );
}

function summarizeActiveSubagents(sessionKey?: string): string | undefined {
  const normalizedSessionKey = sessionKey?.trim();
  if (!normalizedSessionKey) {
    return undefined;
  }

  const activeCount = countActiveRunsForSession(normalizedSessionKey);
  if (activeCount <= 0) {
    return undefined;
  }

  const activeRuns = listSubagentRunsForRequester(normalizedSessionKey)
    .filter((entry) => typeof entry.endedAt !== "number")
    .toSorted((a, b) => a.createdAt - b.createdAt);
  const labels = activeRuns
    .slice(0, 3)
    .map((entry) => summarizeSubagentLabel(entry))
    .filter((value): value is string => Boolean(value));

  const runLabel = activeCount === 1 ? "run" : "runs";
  if (labels.length === 0) {
    return `${activeCount} active subagent ${runLabel}.`;
  }

  const remaining = Math.max(0, activeCount - labels.length);
  const more = remaining > 0 ? ` +${remaining} more` : "";
  return `${activeCount} active subagent ${runLabel}: ${labels.join("; ")}${more}`;
}

export function isMemoryRecallAvailable(cfg?: OpenClawConfig, agentId?: string): boolean {
  if (!cfg || !agentId?.trim()) {
    return false;
  }
  const resolved = resolveMemorySearchConfig(cfg, agentId.trim());
  return resolved?.enabled === true;
}

export function buildPendingMutatingToolFailure(
  lastToolError: LastToolErrorLike | undefined,
  now = Date.now(),
): SessionPendingMutatingToolFailure | undefined {
  if (!lastToolError?.mutatingAction || !lastToolError.actionFingerprint) {
    return undefined;
  }
  return {
    toolName: lastToolError.toolName,
    meta: lastToolError.meta,
    error: lastToolError.error,
    actionFingerprint: lastToolError.actionFingerprint,
    updatedAt: now,
  };
}

export function buildAgentSessionSnapshot(params: {
  prompt: string;
  cfg?: OpenClawConfig;
  agentId?: string;
  sessionKey?: string;
  previousSessionEntry?: SessionEntry;
  pendingMutatingToolFailure?: SessionPendingMutatingToolFailure;
}): AgentSessionSnapshot {
  return {
    requestExcerpt: normalizeSnapshotExcerpt(params.prompt),
    memoryAvailable: isMemoryRecallAvailable(params.cfg, params.agentId),
    activeSubagentSummary: summarizeActiveSubagents(params.sessionKey),
    unresolvedMutatingToolFailure:
      params.pendingMutatingToolFailure ?? params.previousSessionEntry?.pendingMutatingToolFailure,
  };
}

export function hasSessionSnapshotContinuity(snapshot?: AgentSessionSnapshot): boolean {
  return Boolean(
    snapshot?.requestExcerpt ||
    snapshot?.activeSubagentSummary ||
    snapshot?.unresolvedMutatingToolFailure,
  );
}

export function shouldRequireMemoryRecall(prompt: string): boolean {
  const normalized = normalizeSnapshotExcerpt(prompt, 512);
  if (!normalized) {
    return false;
  }
  return PRIOR_WORK_RECALL_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function didUseMemoryRecallTools(toolMetas: Array<{ toolName?: string }>): boolean {
  return toolMetas.some((entry) => {
    const toolName = entry.toolName?.trim().toLowerCase();
    return toolName === "memory_search" || toolName === "memory_get";
  });
}
