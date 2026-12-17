// Bundled OpenAI-completions transport for the Pi entry.
//
// The Pi entry must load on any Pi version, so it imports nothing from
// @earendil-works/pi-ai: host package layouts and subpath exports change
// between releases (0.1.0 broke on `pi-ai/api/openai-completions` not
// resolving from an installed extension). This module implements the
// small stable surface the runtime needs: an event stream with
// push/end/result semantics and a streamSimple that speaks the
// OpenAI chat-completions wire protocol directly.

export class EventStream implements AsyncIterable<any> {
  #queue: any[] = [];
  #waiting: ((value: IteratorResult<any>) => void) | undefined;
  #ended = false;
  #finalMessage: any;
  #resultPromise: Promise<any>;
  #resolveResult: (value: any) => void = () => {};
  constructor() {
    this.#resultPromise = new Promise(resolve => { this.#resolveResult = resolve; });
  }
  push(event: any) {
    if (this.#ended) return;
    if (event?.type === 'done') this.#finalMessage = event.message;
    if (event?.type === 'error') this.#finalMessage = event.error;
    if (this.#waiting) { const w = this.#waiting; this.#waiting = undefined; w({ value: event, done: false }); }
    else this.#queue.push(event);
  }
  end(message?: any) {
    if (this.#ended) return;
    this.#ended = true;
    if (message !== undefined) this.#finalMessage = message;
    this.#resolveResult(this.#finalMessage);
    if (this.#waiting) { const w = this.#waiting; this.#waiting = undefined; w({ value: undefined, done: true }); }
  }
  result() { return this.#resultPromise; }
  [Symbol.asyncIterator]() {
    return {
      next: (): Promise<IteratorResult<any>> => {
        if (this.#queue.length) return Promise.resolve({ value: this.#queue.shift(), done: false });
        if (this.#ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise(resolve => { this.#waiting = resolve; });
      },
    };
  }
}

export const createStream = () => new EventStream();

const textOf = (content: any): string =>
  typeof content === 'string' ? content :
  Array.isArray(content) ? content.filter(p => p?.type === 'text').map(p => p.text ?? '').join('') : '';

const imagesOf = (content: any): any[] =>
  Array.isArray(content) ? content.filter(p => p?.type === 'image') : [];

function convertMessages(context: Record<string, any>): Record<string, any>[] {
  const out: Record<string, any>[] = [];
  if (context.systemPrompt) out.push({ role: 'system', content: context.systemPrompt });
  for (const message of context.messages ?? []) {
    if (message.role === 'user') {
      const images = imagesOf(message.content);
      if (!images.length) { out.push({ role: 'user', content: textOf(message.content) }); continue; }
      const parts: Record<string, any>[] = [];
      const text = textOf(message.content);
      if (text) parts.push({ type: 'text', text });
      for (const image of images) parts.push({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } });
      out.push({ role: 'user', content: parts });
    } else if (message.role === 'assistant') {
      const blocks = Array.isArray(message.content) ? message.content : [];
      const text = blocks.filter(b => b?.type === 'text').map(b => b.text ?? '').join('');
      const thinking = blocks.filter(b => b?.type === 'thinking').map(b => b.thinking ?? '').join('');
      const calls = blocks.filter(b => b?.type === 'toolCall');
      out.push({
        role: 'assistant',
        content: text || null,
        ...(thinking ? { reasoning_content: thinking } : {}),
        ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) } })) } : {}),
      });
    } else if (message.role === 'toolResult') {
      out.push({ role: 'tool', tool_call_id: message.toolCallId, content: textOf(message.content) });
      const images = imagesOf(message.content);
      if (images.length) out.push({ role: 'user', content: images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } })) });
    }
  }
  return out;
}

const stopReason = (finish: string | null, hasTools: boolean): string =>
  finish === 'tool_calls' || finish === 'function_call' ? 'toolUse' :
  finish === 'length' ? 'length' :
  finish === 'content_filter' ? 'error' :
  finish ? 'stop' : hasTools ? 'toolUse' : 'stop';

export function streamSimple(model: Record<string, any>, context: Record<string, any>, options: Record<string, any> = {}): EventStream {
  const out = new EventStream();
  const message: Record<string, any> = {
    role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
    responseId: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'stop', timestamp: Date.now(),
  };
  void (async () => {
    // Block indexes follow first-appearance order; a block closes when a
    // different block starts or the stream finishes.
    const blocks = new Map<string, { index: number; kind: string; tool?: Record<string, any> }>();
    let openKey: string | undefined;
    const closeOpen = () => {
      if (!openKey) return;
      const block = blocks.get(openKey)!;
      const content = message.content[block.index];
      if (block.kind === 'text') out.push({ type: 'text_end', contentIndex: block.index, content: content.text, partial: message });
      if (block.kind === 'thinking') out.push({ type: 'thinking_end', contentIndex: block.index, content: content.thinking, partial: message });
      if (block.kind === 'tool') {
        try { block.tool!.arguments = JSON.parse(content.argumentsText || '{}'); } catch { block.tool!.arguments = {}; }
        delete content.argumentsText;
        out.push({ type: 'toolcall_end', contentIndex: block.index, toolCall: block.tool, partial: message });
      }
      openKey = undefined;
    };
    const openBlock = (key: string, kind: string, init: Record<string, any>) => {
      if (openKey === key) return blocks.get(key)!;
      closeOpen();
      let block = blocks.get(key);
      if (!block) {
        block = { index: message.content.length, kind, tool: init.type === 'toolCall' ? init : undefined };
        blocks.set(key, block);
        message.content.push(init);
        if (kind === 'text') out.push({ type: 'text_start', contentIndex: block.index, partial: message });
        if (kind === 'thinking') out.push({ type: 'thinking_start', contentIndex: block.index, partial: message });
        if (kind === 'tool') out.push({ type: 'toolcall_start', contentIndex: block.index, partial: message });
      }
      openKey = key;
      return block;
    };
    try {
      out.push({ type: 'start', partial: message });
      const apiKey = options.apiKey;
      if (!apiKey) throw Error('CrowLLM API key required');
      const body: Record<string, any> = {
        model: model.id, messages: convertMessages(context), stream: true,
        stream_options: { include_usage: true },
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        ...(options.reasoning ? { reasoning_effort: options.reasoning } : {}),
        ...(context.tools?.length ? { tools: context.tools.map((t: Record<string, any>) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      };
      const response = await fetch(String(model.baseUrl).replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey, ...(options.headers ?? {}) },
        body: JSON.stringify(body), signal: options.signal,
      });
      if (!response.ok || !response.body) {
        const detail = (await response.text().catch(() => '')).slice(0, 500);
        throw Error('CrowLLM gateway HTTP ' + response.status + (detail ? ': ' + detail : ''));
      }
      let finish: string | null = null;
      const handleChunk = (chunk: Record<string, any>) => {
        if (chunk.id) message.responseId = chunk.id;
        if (chunk.usage) {
          const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
          const input = Math.max(0, (chunk.usage.prompt_tokens ?? 0) - cached);
          const output = chunk.usage.completion_tokens ?? 0;
          const rates = model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
          message.usage = {
            input, output, cacheRead: cached, cacheWrite: 0,
            totalTokens: chunk.usage.total_tokens ?? input + output + cached,
            cost: {
              input: input * rates.input / 1e6, output: output * rates.output / 1e6,
              cacheRead: cached * (rates.cacheRead ?? 0) / 1e6, cacheWrite: 0, total: 0,
            },
          };
          message.usage.cost.total = message.usage.cost.input + message.usage.cost.output + message.usage.cost.cacheRead;
        }
        const choice = chunk.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finish = choice.finish_reason;
        const delta = choice.delta ?? {};
        const reasoning = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoning === 'string' && reasoning) {
          const block = openBlock('thinking', 'thinking', { type: 'thinking', thinking: '' });
          message.content[block.index].thinking += reasoning;
          out.push({ type: 'thinking_delta', contentIndex: block.index, delta: reasoning, partial: message });
        }
        if (typeof delta.content === 'string' && delta.content) {
          const block = openBlock('text', 'text', { type: 'text', text: '' });
          message.content[block.index].text += delta.content;
          out.push({ type: 'text_delta', contentIndex: block.index, delta: delta.content, partial: message });
        }
        for (const call of delta.tool_calls ?? []) {
          const key = 'tool:' + (call.index ?? 0);
          const existing = blocks.get(key);
          const block = openBlock(key, 'tool', existing ? message.content[existing.index] : { type: 'toolCall', id: call.id ?? '', name: call.function?.name ?? '', arguments: {}, argumentsText: '' });
          const content = message.content[block.index];
          if (call.id) content.id = call.id;
          if (call.function?.name) content.name = call.function.name;
          if (block.tool) { block.tool.id = content.id; block.tool.name = content.name; }
          const argsDelta = call.function?.arguments;
          if (typeof argsDelta === 'string' && argsDelta) {
            content.argumentsText += argsDelta;
            out.push({ type: 'toolcall_delta', contentIndex: block.index, delta: argsDelta, partial: message });
          }
        }
      };
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const raw = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          for (const line of raw.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') continue;
            handleChunk(JSON.parse(data));
          }
        }
      }
      closeOpen();
      message.stopReason = stopReason(finish, message.content.some((b: Record<string, any>) => b.type === 'toolCall'));
      if (message.stopReason === 'error') message.errorMessage = 'CrowLLM gateway stopped the response (content_filter)';
      out.push({ type: 'done', reason: message.stopReason, message });
      out.end(message);
    } catch (e) {
      closeOpen();
      const aborted = options.signal?.aborted;
      message.stopReason = aborted ? 'aborted' : 'error';
      message.errorMessage = e instanceof Error ? e.message : 'CrowLLM request failed';
      out.push({ type: 'error', reason: message.stopReason, error: message });
      out.end(message);
    }
  })();
  return out;
}
