import { createStream, streamSimple } from './stream.ts';
import { install } from './runtime.ts';
import type { RuntimeOptions } from './runtime.ts';

// No @earendil-works/pi-ai imports here, on purpose: the entry must load
// on any Pi version, and host subpath exports change between releases.
// The bundled transport in ./stream.ts speaks the wire protocol itself.
export const createExtension = (options?:RuntimeOptions) => (api:Parameters<typeof install>[1]) =>
  install('pi',api,{createStream,stream:streamSimple as any},options);
export default createExtension();
