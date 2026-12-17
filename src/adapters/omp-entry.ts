import { createAssistantMessageEventStream, streamSimple } from '@oh-my-pi/pi-ai';
import { install } from './runtime.ts';
import type { RuntimeOptions } from './runtime.ts';

export const createExtension = (options?:RuntimeOptions) => (api:Parameters<typeof install>[1]) =>
  install('omp',api,{createStream:createAssistantMessageEventStream,stream:streamSimple as any},options);
export default createExtension();
