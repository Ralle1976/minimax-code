import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { streamSimple } from '@earendil-works/pi-ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IAgentConfig } from '@mavis/protocol';

import { LocalModelResolver } from '../../src/service/model-system/resolution/local-model-resolver.js';
import { modelRefForModel } from '../../src/service/model-system/resolution/model-ref.js';
import type {
  LocalByokProviderConfig,
  LocalModelConfig,
} from '../../src/service/model-system/contracts.js';

interface RecordedRequest {
  readonly path: string;
  readonly headers: IncomingMessage['headers'];
}

const API_KEY = ['sk', 'synthetic', 'fixture'].join('-');
const MODEL_ID = 'cc-model';
const SESSION_ID = 'conversation-7f3a';

const AGENT_CONFIG: IAgentConfig = {
  system_prompt: 'system',
  agent_id: 'agent-commandcode',
  tools: [],
  skills: [],
};

function sse(response: ServerResponse, events: readonly string[]): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of events) response.write(event);
  response.end();
}

const OPENAI_COMPLETIONS_STREAM = [
  `data: ${JSON.stringify({
    id: 'chatcmpl_fixture',
    object: 'chat.completion.chunk',
    model: MODEL_ID,
    choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }],
  })}\n\n`,
  `data: ${JSON.stringify({
    id: 'chatcmpl_fixture',
    object: 'chat.completion.chunk',
    model: MODEL_ID,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  })}\n\n`,
  'data: [DONE]\n\n',
];

const OPENAI_RESPONSES_STREAM = [
  `event: response.completed\ndata: ${JSON.stringify({
    type: 'response.completed',
    response: {
      id: 'resp_fixture',
      object: 'response',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
  })}\n\n`,
];

const ANTHROPIC_MESSAGES_STREAM = [
  `event: message_start\ndata: ${JSON.stringify({
    type: 'message_start',
    message: {
      id: 'msg_fixture',
      type: 'message',
      role: 'assistant',
      model: MODEL_ID,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  })}\n\n`,
  `event: content_block_start\ndata: ${JSON.stringify({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  })}\n\n`,
  `event: content_block_delta\ndata: ${JSON.stringify({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: 'ok' },
  })}\n\n`,
  `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`,
  `event: message_delta\ndata: ${JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 1 },
  })}\n\n`,
  `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
];

function respondTo(path: string, response: ServerResponse): void {
  if (path.endsWith('/chat/completions')) return sse(response, OPENAI_COMPLETIONS_STREAM);
  if (path.endsWith('/responses')) return sse(response, OPENAI_RESPONSES_STREAM);
  if (path.endsWith('/messages')) return sse(response, ANTHROPIC_MESSAGES_STREAM);
  response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"unexpected path"}');
}

/**
 * Command Code routes by conversation, so a custom provider aimed at its host has
 * to carry the conversation identity on the wire. The fixture keeps the real SDK
 * serializer and transport in the loop: the resolver still sees the Command Code
 * base URL, while the request lands on a local server that records what arrived.
 */
describe('Command Code session identity on the wire', () => {
  let server: ReturnType<typeof createServer>;
  let requests: RecordedRequest[];

  const port = (): number => (server.address() as AddressInfo).port;

  const localFetch = ((input: unknown, init?: RequestInit) => {
    const local = new URL(input instanceof Request ? input.url : String(input));
    local.protocol = 'http:';
    local.host = `127.0.0.1:${port()}`;
    return fetch(local.href, init);
  }) as unknown as typeof globalThis.fetch;

  const send = async (input: {
    readonly api: string;
    readonly baseURL: string;
    readonly sessionId: string;
    readonly compat?: LocalModelConfig['compat'];
  }): Promise<RecordedRequest[]> => {
    const modelConfig: LocalModelConfig = input.compat ? { compat: input.compat } : {};
    const byok: LocalByokProviderConfig = {
      custom_provider: {
        commandcode: {
          api: input.api,
          options: { apiKey: API_KEY, baseURL: input.baseURL },
          models: { [MODEL_ID]: modelConfig },
        },
      },
    };
    const resolver = new LocalModelResolver({ byokConfigGetter: () => byok });
    const resolved = await resolver.resolveModel({
      sessionId: input.sessionId,
      turnId: 'turn-commandcode',
      agentConfig: {
        ...AGENT_CONFIG,
        model: modelRefForModel('custom_provider:commandcode', MODEL_ID, modelConfig),
      },
    });

    requests = [];
    await streamSimple(
      resolved.model,
      {
        systemPrompt: 'Follow instructions.',
        messages: [{ role: 'user', content: 'Hi', timestamp: Date.now() }],
      },
      {
        apiKey: API_KEY,
        sessionId: input.sessionId,
        // What `composeStreamFn` merges from the resolved model config.
        ...(resolved.headers ? { headers: resolved.headers } : {}),
        fetch: localFetch,
      },
    )
      .result()
      .catch(() => undefined);
    return requests;
  };

  beforeEach(async () => {
    requests = [];
    server = createServer(async (request, response) => {
      for await (const _chunk of request) {
        // Drain the request body so the client can finish sending.
      }
      requests.push({ path: request.url ?? '', headers: request.headers });
      respondTo(request.url ?? '', response);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  });

  afterEach(async () => {
    if (!server?.listening) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it.each([
    ['openai-completions', 'https://api.commandcode.ai/v1', '/v1/chat/completions'],
    ['openai-responses', 'https://api.commandcode.ai/v1', '/v1/responses'],
    ['anthropic-messages', 'https://api.commandcode.ai', '/v1/messages'],
  ])(
    'sends the conversation identity to %s on Command Code',
    async (api, baseURL, expectedPath) => {
      const seen = await send({ api, baseURL, sessionId: SESSION_ID });

      expect(seen.length).toBeGreaterThan(0);
      const [request] = seen;
      expect(request?.path).toBe(expectedPath);
      expect(request?.headers['commandcode-session-id']).toBe(SESSION_ID);
    },
  );

  it('adds the affinity fallbacks Command Code accepts on both gated protocols', async () => {
    const completions = await send({
      api: 'openai-completions',
      baseURL: 'https://api.commandcode.ai/v1',
      sessionId: SESSION_ID,
    });
    expect(completions[0]?.headers['x-session-affinity']).toBe(SESSION_ID);
    expect(completions[0]?.headers.session_id).toBe(SESSION_ID);

    const messages = await send({
      api: 'anthropic-messages',
      baseURL: 'https://api.commandcode.ai',
      sessionId: SESSION_ID,
    });
    expect(messages[0]?.headers['x-session-affinity']).toBe(SESSION_ID);
  });

  it('keeps one identity per conversation and mints a new one for the next', async () => {
    const first = await send({
      api: 'openai-completions',
      baseURL: 'https://api.commandcode.ai/v1',
      sessionId: SESSION_ID,
    });
    const again = await send({
      api: 'openai-completions',
      baseURL: 'https://api.commandcode.ai/v1',
      sessionId: SESSION_ID,
    });
    const next = await send({
      api: 'openai-completions',
      baseURL: 'https://api.commandcode.ai/v1',
      sessionId: 'conversation-9b10',
    });

    expect(first[0]?.headers['commandcode-session-id']).toBe(SESSION_ID);
    expect(again[0]?.headers['commandcode-session-id']).toBe(SESSION_ID);
    expect(next[0]?.headers['commandcode-session-id']).toBe('conversation-9b10');
  });

  it.each([
    'https://evil-api.commandcode.ai.example/v1',
    'https://notcommandcode.ai/v1',
    'https://commandcode.ai.evil.example/v1',
  ])('sends no Command Code identity to the spoofed host %s', async (baseURL) => {
    const seen = await send({ api: 'openai-completions', baseURL, sessionId: SESSION_ID });

    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]?.headers['commandcode-session-id']).toBeUndefined();
    expect(seen[0]?.headers['x-session-affinity']).toBeUndefined();
  });

  it('leaves an unrelated custom provider unchanged', async () => {
    const seen = await send({
      api: 'openai-completions',
      baseURL: 'https://relay.example/v1',
      sessionId: SESSION_ID,
    });

    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]?.headers['commandcode-session-id']).toBeUndefined();
    expect(seen[0]?.headers['x-session-affinity']).toBeUndefined();
    // The identity every custom provider already carries stays in place.
    expect(seen[0]?.headers['x-mavis-session-id']).toBe(SESSION_ID);
  });

  it('lets an explicit per-model override win over the Command Code default', async () => {
    const seen = await send({
      api: 'openai-completions',
      baseURL: 'https://api.commandcode.ai/v1',
      sessionId: SESSION_ID,
      compat: { sendSessionAffinityHeaders: false },
    });

    expect(seen[0]?.headers['commandcode-session-id']).toBe(SESSION_ID);
    expect(seen[0]?.headers['x-session-affinity']).toBeUndefined();
  });
});
