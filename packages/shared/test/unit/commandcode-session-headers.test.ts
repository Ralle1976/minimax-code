import { describe, expect, it } from 'vitest';
import {
  COMMAND_CODE_SESSION_HEADER,
  isCommandCodeApiUrl,
  withCommandCodeSessionHeaders,
} from '../../src/commandcode-session-headers.js';

const SESSION_ID = 'conversation-7f3a';

describe('isCommandCodeApiUrl', () => {
  it.each([
    'https://api.commandcode.ai',
    'https://api.commandcode.ai/v1',
    'https://commandcode.ai',
    'https://API.CommandCode.AI/v1',
    'http://api.commandcode.ai/v1',
  ])('accepts the Command Code host and its subdomains: %s', (url) => {
    expect(isCommandCodeApiUrl(url)).toBe(true);
  });

  it.each([
    'https://notcommandcode.ai/v1',
    'https://evil-api.commandcode.ai.example/v1',
    'https://commandcode.ai.evil.example/v1',
    'https://api.commandcode.ai.evil.example/v1',
    'https://example.com/?host=api.commandcode.ai',
    'https://example.com/api.commandcode.ai',
    'ftp://api.commandcode.ai',
    'api.commandcode.ai',
    '',
    undefined,
  ])('rejects anything that only looks like Command Code: %s', (url) => {
    expect(isCommandCodeApiUrl(url)).toBe(false);
  });
});

describe('withCommandCodeSessionHeaders', () => {
  it('attaches the conversation identity to a Command Code request', () => {
    expect(
      withCommandCodeSessionHeaders('https://api.commandcode.ai/v1', undefined, SESSION_ID),
    ).toEqual({ [COMMAND_CODE_SESSION_HEADER]: SESSION_ID });
  });

  it('keeps configured headers and replaces a stale session header case-insensitively', () => {
    const merged = withCommandCodeSessionHeaders(
      'https://api.commandcode.ai/v1',
      { authorization: 'Bearer key', 'commandcode-session-id': 'stale' },
      SESSION_ID,
    );

    expect(merged).toEqual({ authorization: 'Bearer key', [COMMAND_CODE_SESSION_HEADER]: SESSION_ID });
  });

  it('leaves an unrelated provider untouched', () => {
    const configured = { authorization: 'Bearer key' };

    expect(withCommandCodeSessionHeaders('https://api.example.com/v1', configured, SESSION_ID)).toEqual(
      configured,
    );
    expect(withCommandCodeSessionHeaders('https://notcommandcode.ai', configured, SESSION_ID)).toEqual(
      configured,
    );
    expect(withCommandCodeSessionHeaders('https://api.example.com/v1', undefined, SESSION_ID)).toBe(
      undefined,
    );
  });

  it('sends no header without a conversation identity', () => {
    expect(withCommandCodeSessionHeaders('https://api.commandcode.ai', { a: 'b' }, '  ')).toEqual({
      a: 'b',
    });
    expect(withCommandCodeSessionHeaders('https://api.commandcode.ai', undefined, undefined)).toBe(
      undefined,
    );
  });

  it('reuses one identity per conversation and differs across conversations', () => {
    const first = withCommandCodeSessionHeaders('https://api.commandcode.ai', undefined, SESSION_ID);
    const second = withCommandCodeSessionHeaders('https://api.commandcode.ai', undefined, SESSION_ID);
    const other = withCommandCodeSessionHeaders(
      'https://api.commandcode.ai',
      undefined,
      'conversation-9b10',
    );

    expect(first?.[COMMAND_CODE_SESSION_HEADER]).toBe(second?.[COMMAND_CODE_SESSION_HEADER]);
    expect(other?.[COMMAND_CODE_SESSION_HEADER]).not.toBe(first?.[COMMAND_CODE_SESSION_HEADER]);
  });
});
