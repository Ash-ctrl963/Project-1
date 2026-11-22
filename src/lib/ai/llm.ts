/**
 * Minimal LLM client abstraction. The assistant only needs "send messages +
 * tool definitions, get content blocks back", so that is all this models --
 * which also lets tests drive the full tool-calling loop with a scripted fake
 * and no network.
 */

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export interface LlmMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

export interface LlmResponse {
  content: ContentBlock[];
}

export interface LlmClient {
  complete(args: {
    system: string;
    messages: LlmMessage[];
    tools: { name: string; description: string; input_schema: Record<string, unknown> }[];
  }): Promise<LlmResponse>;
}

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

export function isLlmConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/** Anthropic Messages API over fetch (no SDK dependency). Not exercised against the live API in tests. */
export function createAnthropicClient(
  apiKey = process.env.ANTHROPIC_API_KEY,
  model = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5"
): LlmClient {
  if (!apiKey) throw new LlmUnavailableError("ANTHROPIC_API_KEY is not set");
  return {
    async complete({ system, messages, tools }) {
      let res: Response;
      try {
        res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({ model, max_tokens: 1500, system, messages, tools }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new LlmUnavailableError("Could not reach the AI provider");
      }
      if (!res.ok) throw new LlmUnavailableError(`AI provider returned ${res.status}`);
      const body = (await res.json()) as { content?: ContentBlock[] };
      return { content: Array.isArray(body.content) ? body.content : [] };
    },
  };
}
