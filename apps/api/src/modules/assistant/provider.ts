import { config } from '../../config.js';
import { HttpError } from '../../http.js';
export type ToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};
export type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};
export type Usage = { prompt_tokens?: number; completion_tokens?: number };
export async function groq(
  messages: Message[],
  signal: AbortSignal,
  budget: number,
  tools?: unknown[],
  stream = false,
) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal,
    headers: { Authorization: `Bearer ${config.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.GROQ_MODEL,
      messages,
      max_completion_tokens: budget,
      reasoning_effort: 'low',
      include_reasoning: false,
      stream,
      ...(tools
        ? { tools, tool_choice: stream ? 'none' : 'auto', parallel_tool_calls: false }
        : {}),
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(
      response.status === 429 ? 429 : 503,
      response.status === 429 ? 'AI_PROVIDER_LIMIT' : 'AI_PROVIDER_UNAVAILABLE',
      response.status === 429
        ? 'Groq is busy or its usage limit has been reached. Please try later.'
        : 'The AI provider is unavailable. Please try later.',
    );
  }
  return response;
}
export async function* streamGroq(
  response: Response,
): AsyncGenerator<{ text?: string; usage?: Usage }> {
  if (!response.body)
    throw new HttpError(503, 'AI_EMPTY_RESPONSE', 'The AI provider returned no answer.');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    ended = false;
  try {
    while (true) {
      const r = await reader.read();
      buffer += decoder.decode(r.value, { stream: !r.done });
      let n: number;
      while ((n = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, n).trim();
        buffer = buffer.slice(n + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          ended = true;
          return;
        }
        const event = JSON.parse(data);
        if (event.error)
          throw new HttpError(503, 'AI_PROVIDER_UNAVAILABLE', 'The AI response was interrupted.');
        const text = event.choices?.[0]?.delta?.content;
        if (text) yield { text };
        if (event.usage) yield { usage: event.usage };
        if (event.x_groq?.usage) yield { usage: event.x_groq.usage };
      }
      if (r.done) break;
    }
    if (!ended)
      throw new HttpError(503, 'AI_INTERRUPTED', 'The AI response was interrupted. Please retry.');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
