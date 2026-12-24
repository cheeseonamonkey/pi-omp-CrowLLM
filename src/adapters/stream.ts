// Bundled OpenAI-completions transport for the Pi entry.
//
// The Pi entry must load on any Pi version, so it imports nothing from
// @earendil-works/pi-ai: host package layouts and subpath exports change
// between releases (0.1.0 broke on `pi-ai/api/openai-completions` not
// resolving from an installed extension). This module implements the
// small stable surface the runtime needs: an event stream with
// push/end/result semantics and a streamSimple that speaks the
// OpenAI chat-completions wire protocol directly.

export type StreamEvent = { type: string; message?: unknown; error?: unknown; [key: string]: unknown };

export class EventStream implements AsyncIterable<StreamEvent> {
  #queue: StreamEvent[] = [];
  #waiting: ((value: IteratorResult<StreamEvent>) => void) | undefined;
  #ended = false;
  #finalMessage: unknown;
  #resultPromise: Promise<unknown>;
  #resolveResult: (value: unknown) => void = () => {};
  constructor() {
    this.#resultPromise = new Promise(resolve => { this.#resolveResult = resolve; });
  }
  push(event: StreamEvent) {
    if (this.#ended) return;
    if (event?.type === 'done') this.#finalMessage = event.message;
    if (event?.type === 'error') this.#finalMessage = event.error;
    if (this.#waiting) { const w = this.#waiting; this.#waiting = undefined; w({ value: event, done: false }); }
    else this.#queue.push(event);
  }
  end(message?: unknown) {
    if (this.#ended) return;
    this.#ended = true;
    if (message !== undefined) this.#finalMessage = message;
    this.#resolveResult(this.#finalMessage);
    if (this.#waiting) { const w = this.#waiting; this.#waiting = undefined; w({ value: undefined, done: true }); }
  }
  result() { return this.#resultPromise; }
  [Symbol.asyncIterator]() {
    return {
      next: (): Promise<IteratorResult<StreamEvent>> => {
        if (this.#queue.length) return Promise.resolve({ value: this.#queue.shift(), done: false });
        if (this.#ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise(resolve => { this.#waiting = resolve; });
      },
    };
  }
}

export const createStream = () => new EventStream();

type JsonRecord = Record<string, unknown>;
type TokenRates = {input:number; output:number; cacheRead?:number; cacheWrite?:number};
type StreamModel = {id:string; provider:string; api:string; baseUrl:string; cost?:TokenRates};
type TextBlock = {type:'text'; text:string};
type ImageBlock = {type:'image'; mimeType:string; data:string};
type ThinkingBlock = {type:'thinking'; thinking:string};
type ToolCallBlock = {type:'toolCall'; id:string; name:string; arguments:unknown; argumentsText?:string};
type ContentBlock = TextBlock | ImageBlock | ThinkingBlock | ToolCallBlock;
type ConversationMessage =
  | {role:'user'; content:string | ContentBlock[]}
  | {role:'assistant'; content:ContentBlock[]}
  | {role:'toolResult'; toolCallId:string; content:string | ContentBlock[]};
type ToolDefinition = {name:string; description?:string; parameters:unknown};
type ConversationContext = {systemPrompt?:string; messages:ConversationMessage[]; tools?:ToolDefinition[]};
type StreamOptions = {apiKey?:string; signal?:AbortSignal; headers?:Record<string,string>; temperature?:number; maxTokens?:number; reasoning?:string};
type OutputText = {type:'text'; text:string};
type OutputThinking = {type:'thinking'; thinking:string};
type OutputToolCall = {type:'toolCall'; id:string; name:string; arguments:unknown; argumentsText?:string};
type OutputBlock = OutputText | OutputThinking | OutputToolCall;
type Usage = {input:number; output:number; cacheRead:number; cacheWrite:number; totalTokens:number; cost:{input:number; output:number; cacheRead:number; cacheWrite:number; total:number}};
type AssistantMessage = {role:'assistant'; content:OutputBlock[]; api:string; provider:string; model:string; responseId?:string; usage:Usage; stopReason:string; timestamp:number; errorMessage?:string};

const textOf = (content: string | ContentBlock[]): string =>
  typeof content === 'string' ? content : content.filter((part): part is TextBlock => part.type === 'text').map(part => part.text).join('');

const imagesOf = (content: string | ContentBlock[]): ImageBlock[] =>
  typeof content === 'string' ? [] : content.filter((part): part is ImageBlock => part.type === 'image');

function convertMessages(context: ConversationContext): JsonRecord[] {
  const out: JsonRecord[] = [];
  if (context.systemPrompt) out.push({ role: 'system', content: context.systemPrompt });
  for (const message of context.messages ?? []) {
    if (message.role === 'user') {
      const images = imagesOf(message.content);
      if (!images.length) { out.push({ role: 'user', content: textOf(message.content) }); continue; }
      const parts: JsonRecord[] = [];
      const text = textOf(message.content);
      if (text) parts.push({ type: 'text', text });
      for (const image of images) parts.push({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } });
      out.push({ role: 'user', content: parts });
    } else if (message.role === 'assistant') {
      const blocks = message.content;
      const text = blocks.filter((block): block is TextBlock => block.type === 'text').map(block => block.text).join('');
      const thinking = blocks.filter((block): block is ThinkingBlock => block.type === 'thinking').map(block => block.thinking).join('');
      const calls = blocks.filter((block): block is ToolCallBlock => block.type === 'toolCall');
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

type ToolCallDelta = {index?:number; id?:string; function?:{name?:string; arguments?:string}};
type ChatDelta = {content?:string; reasoning?:string; reasoning_content?:string; tool_calls?:ToolCallDelta[]};
type ChatChoice = {finish_reason?:string | null; delta?:ChatDelta};
type WireUsage = {prompt_tokens?:number; completion_tokens?:number; total_tokens?:number; prompt_tokens_details?:{cached_tokens?:number}};
type ChatChunk = {id?:string; usage?:WireUsage; choices?:ChatChoice[]};

const isRecord = (value:unknown): value is JsonRecord => value !== null && typeof value === 'object' && !Array.isArray(value);
const stringField = (value:unknown): string | undefined => typeof value === 'string' ? value : undefined;
const countField = (value:unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

function parseToolCall(value:unknown): ToolCallDelta | undefined {
  if (!isRecord(value)) return undefined;
  const fn = isRecord(value.function) ? value.function : undefined;
  const index = countField(value.index);
  const id = stringField(value.id);
  const name = fn ? stringField(fn.name) : undefined;
  const args = fn ? stringField(fn.arguments) : undefined;
  return {
    ...(index !== undefined ? {index} : {}),
    ...(id !== undefined ? {id} : {}),
    ...(fn ? {function:{...(name !== undefined ? {name} : {}), ...(args !== undefined ? {arguments:args} : {})}} : {}),
  };
}

function parseChatChunk(value:unknown): ChatChunk {
  if (!isRecord(value)) throw Error('Invalid chat-completions event');
  let usage:WireUsage | undefined;
  if (isRecord(value.usage)) {
    const details = isRecord(value.usage.prompt_tokens_details) ? value.usage.prompt_tokens_details : undefined;
    const prompt = countField(value.usage.prompt_tokens);
    const completion = countField(value.usage.completion_tokens);
    const total = countField(value.usage.total_tokens);
    const cached = details ? countField(details.cached_tokens) : undefined;
    usage = {
      ...(prompt !== undefined ? {prompt_tokens:prompt} : {}),
      ...(completion !== undefined ? {completion_tokens:completion} : {}),
      ...(total !== undefined ? {total_tokens:total} : {}),
      ...(cached !== undefined ? {prompt_tokens_details:{cached_tokens:cached}} : {}),
    };
  }
  let choices:ChatChoice[] | undefined;
  if (value.choices !== undefined) {
    if (!Array.isArray(value.choices)) throw Error('Invalid chat-completions choices');
    choices = value.choices.flatMap((choice):ChatChoice[] => {
      if (!isRecord(choice)) return [];
      const rawDelta = isRecord(choice.delta) ? choice.delta : undefined;
      const rawCalls = rawDelta?.tool_calls;
      if (rawCalls !== undefined && !Array.isArray(rawCalls)) throw Error('Invalid chat-completions tool calls');
      const calls = Array.isArray(rawCalls) ? rawCalls.map(parseToolCall).filter((call):call is ToolCallDelta => call !== undefined) : undefined;
      const content = rawDelta ? stringField(rawDelta.content) : undefined;
      const reasoning = rawDelta ? stringField(rawDelta.reasoning) : undefined;
      const reasoningContent = rawDelta ? stringField(rawDelta.reasoning_content) : undefined;
      const delta:ChatDelta | undefined = rawDelta ? {
        ...(content !== undefined ? {content} : {}),
        ...(reasoning !== undefined ? {reasoning} : {}),
        ...(reasoningContent !== undefined ? {reasoning_content:reasoningContent} : {}),
        ...(calls ? {tool_calls:calls} : {}),
      } : undefined;
      const finish = choice.finish_reason;
      return [{...(typeof finish === 'string' || finish === null ? {finish_reason:finish} : {}), ...(delta ? {delta} : {})}];
    });
  }
  const id = stringField(value.id);
  return {...(id !== undefined ? {id} : {}), ...(usage ? {usage} : {}), ...(choices ? {choices} : {})};
}

const stopReason = (finish: string | null, hasTools: boolean): string =>
  finish === 'tool_calls' || finish === 'function_call' ? 'toolUse' :
  finish === 'length' ? 'length' :
  finish === 'content_filter' ? 'error' :
  finish ? 'stop' : hasTools ? 'toolUse' : 'stop';

export function streamSimple(model: StreamModel, context: ConversationContext, options: StreamOptions = {}): EventStream {
  const out = new EventStream();
  const message: AssistantMessage = {
    role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
    responseId: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'stop', timestamp: Date.now(),
  };
  void (async () => {
    // Block indexes follow first-appearance order; a block closes when a
    // different block starts or the stream finishes.
    const blocks = new Map<string, { index: number; kind: 'text' | 'thinking' | 'tool' }>();
    let openKey: string | undefined;
    const closeOpen = () => {
      if (!openKey) return;
      const block = blocks.get(openKey)!;
      const content = message.content[block.index];
      if (content.type === 'text') out.push({ type: 'text_end', contentIndex: block.index, content: content.text, partial: message });
      if (content.type === 'thinking') out.push({ type: 'thinking_end', contentIndex: block.index, content: content.thinking, partial: message });
      if (content.type === 'toolCall') {
        try { content.arguments = JSON.parse(content.argumentsText || '{}'); } catch { content.arguments = {}; }
        delete content.argumentsText;
        out.push({ type: 'toolcall_end', contentIndex: block.index, toolCall: content, partial: message });
      }
      openKey = undefined;
    };
    const openBlock = (key: string, kind: 'text' | 'thinking' | 'tool', init: OutputBlock) => {
      if (openKey === key) return blocks.get(key)!;
      closeOpen();
      let block = blocks.get(key);
      if (!block) {
        block = { index: message.content.length, kind };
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
      const body: JsonRecord = {
        model: model.id, messages: convertMessages(context), stream: true,
        stream_options: { include_usage: true },
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        ...(options.reasoning ? { reasoning_effort: options.reasoning } : {}),
        ...(context.tools?.length ? { tools: context.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      };
      const headers = { 'content-type':'application/json', authorization:'Bearer ' + apiKey, ...(options.headers ?? {}) };
      const response = await fetch(String(model.baseUrl).replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify(body), signal: options.signal,
      });
      if (!response.ok || !response.body) {
        const detail = (await response.text().catch(() => '')).slice(0, 500);
        throw Error('CrowLLM gateway HTTP ' + response.status + (detail ? ': ' + detail : ''));
      }
      let finish: string | null = null;
      const handleChunk = (chunk: ChatChunk) => {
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
          const content = message.content[block.index];
          if (content.type !== 'thinking') throw Error('Invalid thinking block state');
          content.thinking += reasoning;
          out.push({ type: 'thinking_delta', contentIndex: block.index, delta: reasoning, partial: message });
        }
        if (typeof delta.content === 'string' && delta.content) {
          const block = openBlock('text', 'text', { type: 'text', text: '' });
          const content = message.content[block.index];
          if (content.type !== 'text') throw Error('Invalid text block state');
          content.text += delta.content;
          out.push({ type: 'text_delta', contentIndex: block.index, delta: delta.content, partial: message });
        }
        for (const call of delta.tool_calls ?? []) {
          const key = 'tool:' + (call.index ?? 0);
          const existing = blocks.get(key);
          const block = openBlock(key, 'tool', existing ? message.content[existing.index] : { type: 'toolCall', id: call.id ?? '', name: call.function?.name ?? '', arguments: {}, argumentsText: '' });
          const content = message.content[block.index];
          if (content.type !== 'toolCall') throw Error('Invalid tool-call block state');
          if (call.id) content.id = call.id;
          if (call.function?.name) content.name = call.function.name;
          const argsDelta = call.function?.arguments;
          if (typeof argsDelta === 'string' && argsDelta) {
            content.argumentsText = (content.argumentsText ?? '') + argsDelta;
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
            handleChunk(parseChatChunk(JSON.parse(data)));
          }
        }
      }
      closeOpen();
      message.stopReason = stopReason(finish, message.content.some(b => b.type === 'toolCall'));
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
