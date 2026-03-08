import { describe, expect, it } from "vitest";
import {
  buildAgentSessionSnapshot,
  didUseMemoryRecallTools,
  shouldRequireMemoryRecall,
} from "./reliability.js";

describe("agent reliability helpers", () => {
  it("detects prompts that should trigger memory recall", () => {
    expect(shouldRequireMemoryRecall("What did we decide last session about the migration?")).toBe(
      true,
    );
    expect(shouldRequireMemoryRecall("Write a new migration for the users table.")).toBe(false);
  });

  it("detects memory recall tool usage from the tool trace", () => {
    expect(didUseMemoryRecallTools([{ toolName: "read" }, { toolName: "memory_search" }])).toBe(
      true,
    );
    expect(didUseMemoryRecallTools([{ toolName: "read" }, { toolName: "grep" }])).toBe(false);
  });

  it("builds a deterministic session snapshot from existing state", () => {
    const snapshot = buildAgentSessionSnapshot({
      prompt: "What did we decide last time about the deploy plan?",
      cfg: {
        agents: {
          defaults: {
            memorySearch: {
              enabled: true,
            },
          },
        },
      } as never,
      agentId: "main",
      previousSessionEntry: {
        sessionId: "s1",
        updatedAt: Date.now(),
        pendingMutatingToolFailure: {
          toolName: "write",
          error: "disk full",
          actionFingerprint: "tool=write|args=abc",
          updatedAt: Date.now(),
        },
      },
    });

    expect(snapshot.requestExcerpt).toBe("What did we decide last time about the deploy plan?");
    expect(snapshot.memoryAvailable).toBe(true);
    expect(snapshot.unresolvedMutatingToolFailure?.toolName).toBe("write");
  });
});
