import { test, expect } from '@playwright/test'
import { checkRun, type Run } from '../src/model'

test('validate rotating paths and reject inconsistent counts or draw assignments', () => {
  const pairs = [
    [0, 3],
    [5, 6],
    [3, 1],
    [6, 4],
    [1, 2],
    [4, 7],
    [2, 0],
    [7, 5],
  ]
  const groups = Array.from({ length: 16 }, (): number[] => [])
  for (let m = 0; m < 21; ++m)
    for (const d of pairs[m % 8]) {
      groups[d].push(m)
      groups[15 - d].push(m)
    }
  const cycle = '2026-01-01T00:00Z'
  const run: Run = {
    id: 'test',
    source: 'test',
    model: 'ICON-CH2-EPS',
    network: 'test',
    times: [cycle],
    cycle,
    trajectoryCount: 84,
    provenance: {
      schema: 2,
      engine: 'test',
      initialization: 'analysis',
      nativeId: 'test',
      physicalCount: 16,
      weatherCount: 21,
      drawsPerMember: 4,
      sampling: 'rotating-4-v1',
      weatherByDraw: groups,
    },
  }
  checkRun(run)
  expect(() => checkRun({ ...run, trajectoryCount: 336 })).toThrow(/provenance/)
  groups[0][0] = 1
  expect(() => checkRun(run)).toThrow(/provenance/)
})
