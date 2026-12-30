import { afterEach, describe, expect, it, vi } from "vitest";
import { streamOpenAICodexResponses } from "../src/providers/openai-codex-responses.ts";
import { streamOpenAIResponses } from "../src/providers/openai-responses.ts";
import type { Context, Model } from "../src/types.ts";

// Regression coverage for #709: the Codex backend does not cache a system
// prompt sent as top-level `instructions`, so it has to travel as the first
// developer message in `input`.

const SYSTEM_PROMPT = "You are the minimax-code agent.\nFollow the repository conventions.";

const CONTEXT: Context = {
	systemPrompt: SYSTEM_PROMPT,
	messages: [{ role: "user", content: "Say hello", timestamp: 0 }],
};

interface CapturedBody {
	instructions?: string;
	input?: Array<{ role: string; content: unknown }>;
}

function mockToken(): string {
	const payload = Buffer.from(
		JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acc_test" } }),
		"utf8",
	).toString("base64");
	return `aaa.${payload}.bbb`;
}

function codexModel(): Model<"openai-codex-responses"> {
	return {
		id: "gpt-5.1-codex",
		name: "GPT-5.1 Codex",
		api: "openai-codex-responses",
		provider: "openai-codex",
		baseUrl: "https://chatgpt.com/backend-api",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 400000,
		maxTokens: 128000,
	};
}

function openaiModel(): Model<"openai-responses"> {
	return {
		id: "gpt-5.1",
		name: "GPT-5.1",
		api: "openai-responses",
		provider: "openai",
		baseUrl: "https://api.openai.com/v1",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 400000,
		maxTokens: 128000,
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("openai-codex request payload", () => {
	it("sends the system prompt as the first developer message instead of instructions", async () => {
		let requestBody: CapturedBody | undefined;
		const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
			requestBody = JSON.parse(String(init?.body)) as CapturedBody;
			return new Response("stop", { status: 400 });
		});
		vi.stubGlobal("fetch", fetchMock);

		await streamOpenAICodexResponses(codexModel(), CONTEXT, {
			apiKey: mockToken(),
			transport: "sse",
		}).result();

		expect(requestBody?.input?.[0]).toEqual({ role: "developer", content: SYSTEM_PROMPT });
		// The backend still requires the field, so it stays present and constant.
		expect(typeof requestBody?.instructions).toBe("string");
		expect(requestBody?.instructions).not.toContain(SYSTEM_PROMPT);
	});

	it("leaves the non-codex Responses payload without top-level instructions", async () => {
		let params: CapturedBody | undefined;
		const fetchMock = vi.fn(async () => new Response("stop", { status: 400 }));

		await streamOpenAIResponses(openaiModel(), CONTEXT, {
			apiKey: "sk-test",
			fetch: fetchMock as unknown as typeof globalThis.fetch,
			onPayload: (payload) => {
				params = payload as CapturedBody;
				return undefined;
			},
		}).result();

		expect(params).not.toHaveProperty("instructions");
		expect(params?.input?.[0]).toEqual({ role: "developer", content: SYSTEM_PROMPT });
	});
});
