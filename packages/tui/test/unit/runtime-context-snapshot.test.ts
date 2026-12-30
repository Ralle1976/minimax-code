import { describe, expect, it, vi } from "vitest";

import { TuiRuntimeAdapter } from "../../src/runtime/adapter.js";

const usageRow = {
  rawJson: JSON.stringify({
    context_usage: {
      context_window_tokens: 400_000,
      used_tokens: 20_000,
      total_count_source: "PROVIDER_USAGE_ANCHORED",
      components: [{ kind: "MESSAGES", tokens: 20_000 }],
    },
  }),
};

function createAdapter(getMessages: (input: { before?: string }) => Promise<unknown>) {
  return new TuiRuntimeAdapter({
    getSession: vi.fn(async () => ({
      session: { id: "session-1", model: { providerId: "minimax", modelId: "MiniMax-M4" } },
    })),
    getMessages: vi.fn(getMessages),
    listModels: vi.fn(async () => []),
  } as never);
}

describe("context snapshot read", () => {
  it("reads committed context usage that falls outside the newest message page", async () => {
    const adapter = createAdapter(async ({ before }) =>
      before === undefined
        ? {
            messages: [{ rawJson: JSON.stringify({ msg_content: "tool result" }) }],
            hasMore: true,
            nextCursor: "msg-80",
          }
        : { messages: [usageRow], hasMore: false },
    );

    await expect(adapter.getContextSnapshot("session-1")).resolves.toMatchObject({
      contextUsage: { contextWindowTokens: 400_000, usedTokens: 20_000 },
    });
  });

  it("stops paging when the newest page already carries usage", async () => {
    const getMessages = vi.fn(async () => ({
      messages: [usageRow],
      hasMore: true,
      nextCursor: "msg-80",
    }));
    const adapter = createAdapter(getMessages);

    await expect(adapter.getContextSnapshot("session-1")).resolves.toMatchObject({
      contextUsage: { usedTokens: 20_000 },
    });
    expect(getMessages).toHaveBeenCalledTimes(1);
  });

  it("stops paging when the session has no older messages", async () => {
    const getMessages = vi.fn(async () => ({
      messages: [{ rawJson: JSON.stringify({ msg_content: "hello" }) }],
      hasMore: false,
    }));
    const adapter = createAdapter(getMessages);

    await expect(adapter.getContextSnapshot("session-1")).resolves.toMatchObject({
      status: "empty",
    });
    expect(getMessages).toHaveBeenCalledTimes(1);
  });
});
