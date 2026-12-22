import { wrap } from 'comlink'
import type { Engine } from './engine'
export const engine = wrap<Engine>(
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
)
