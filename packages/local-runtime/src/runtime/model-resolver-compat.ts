import type { Api, Model } from '@earendil-works/pi-ai';
import { isFirstPartyMinimaxMessagesRoute } from '@mavis/config';
import { isCommandCodeApiUrl } from '@mavis/shared';

export function resolveLocalModelCompatibility(input: {
  api: Api;
  provider: string;
  baseUrl: string;
  forceAdaptiveThinking: boolean;
  completionsThinkingCompat?: Model<Api>['compat'];
}): Model<Api>['compat'] | undefined {
  const firstPartyMinimaxMessages = isFirstPartyMinimaxMessagesRoute(
    input.api,
    input.provider,
  );
  // Command Code keeps a conversation on one replica, so the two protocols that
  // gate their affinity headers behind a compat flag get it by default.
  const commandCode =
    (input.api === 'openai-completions' || input.api === 'anthropic-messages') &&
    isCommandCodeApiUrl(input.baseUrl);
  const compat: Model<Api>['compat'] = {
    ...(input.forceAdaptiveThinking ? { forceAdaptiveThinking: true } : {}),
    ...(input.completionsThinkingCompat ?? {}),
    ...(firstPartyMinimaxMessages ? { supportsLongCacheRetention: false } : {}),
    ...(commandCode ? { sendSessionAffinityHeaders: true } : {}),
  };
  return Object.keys(compat).length > 0 ? compat : undefined;
}
