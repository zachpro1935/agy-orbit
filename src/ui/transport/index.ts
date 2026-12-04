import { HttpTransport } from './httpTransport.js';
import { McpAppTransport } from './mcpTransport.js';
import type { OrbitTransport } from './types.js';

export function createOrbitTransport(): OrbitTransport {
  const isEmbedded = typeof window !== 'undefined' && window.parent !== window;
  return isEmbedded ? new McpAppTransport() : new HttpTransport();
}

export type { HostContextState, InitialViewMode, OrbitTransport } from './types.js';
