import { createAssistantMessageEventStream, getApiProvider } from '@mariozechner/pi-ai';
import { install } from './runtime.ts';
import type { RuntimeOptions } from './runtime.ts';

export const createExtension = (options?:RuntimeOptions) => (api:Parameters<typeof install>[1]) => {
  // Capture the host's built-in transport before registering our wrapper.
  const provider = getApiProvider('openai-completions');
  if (!provider) throw Error('CrowLLM requires Pi’s openai-completions provider');
  return install('pi',api,{createStream:createAssistantMessageEventStream,stream:provider.streamSimple as any},options);
};
export default createExtension();
