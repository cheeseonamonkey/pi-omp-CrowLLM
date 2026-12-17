import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import { install } from './runtime.ts';
import type { RuntimeOptions } from './runtime.ts';

export const createExtension = (options?:RuntimeOptions) => (api:Parameters<typeof install>[1]) =>
  install('pi',api,{createStream:createAssistantMessageEventStream,stream:streamSimple as any},options);
export default createExtension();
