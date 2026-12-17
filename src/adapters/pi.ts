import { register, projectModel } from './shared.ts';
import type { Discovery } from '../core/discovery.ts';
export { projectModel };
export const registerCrowLLM = (api: Parameters<typeof register>[1], discovery: Discovery, options?: Parameters<typeof register>[3]) =>
  register('pi',api,discovery,options);
