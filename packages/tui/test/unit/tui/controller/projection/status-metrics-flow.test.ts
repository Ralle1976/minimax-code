import { describe, expect, it, vi } from "vitest";
import { TuiStatusMetricsFlow } from "../../../../../src/tui/controller/projection/status-metrics-flow.js";
import type { TuiContextSnapshotResponse } from "../../../../../src/runtime/port.js";

const usage = {
  contextWindowTokens: 400_000,
  usedTokens: 120_000,
  totalCountSource: "PROVIDER_USAGE_ANCHORED" as const,
  components: [{ kind: "MESSAGES" as const, tokens: 120_000 }],
};

function createFlow(
  getContextSnapshot: (sessionId: string) => Promise<TuiContextSnapshotResponse>,
) {
  const applied: Array<{ contextSnapshot?: TuiContextSnapshotResponse }> = [];
  const flow = new TuiStatusMetricsFlow({
    runtime: { getContextSnapshot },
    currentSessionId: () => "session-1",
    currentAccount: () => undefined,
    apply: (patch) => {
      applied.push(patch);
    },
  });
  return { flow, applied };
}

describe("status metrics context refresh", () => {
  it("keeps the last good context usage when a refresh fails", async () => {
    const getContextSnapshot = vi
      .fn<(sessionId: string) => Promise<TuiContextSnapshotResponse>>()
      .mockResolvedValueOnce({ status: "live", contextUsage: usage })
      .mockRejectedValueOnce(new Error("runtime unavailable"));
    const { flow, applied } = createFlow(getContextSnapshot);

    await flow.refreshContext("session-1");
    await flow.refreshContext("session-1");

    expect(applied).toEqual([{ contextSnapshot: { status: "live", contextUsage: usage } }]);
  });

  it("still replaces the snapshot when a later read succeeds", async () => {
    const getContextSnapshot = vi
      .fn<(sessionId: string) => Promise<TuiContextSnapshotResponse>>()
      .mockResolvedValueOnce({ status: "live", contextUsage: usage })
      .mockRejectedValueOnce(new Error("runtime unavailable"))
      .mockResolvedValueOnce({ status: "empty" });
    const { flow, applied } = createFlow(getContextSnapshot);

    await flow.refreshContext("session-1");
    await flow.refreshContext("session-1");
    await flow.refreshContext("session-1");

    expect(applied).toEqual([
      { contextSnapshot: { status: "live", contextUsage: usage } },
      { contextSnapshot: { status: "empty" } },
    ]);
  });
});
