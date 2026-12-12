import {describe, expect, it} from 'vitest'
import {activityPoints} from './Dashboard'
import type {Overview} from './data'

const asOf = Date.UTC(2026, 0, 1, 12, 2, 5)
const lastRecent = Math.floor(asOf / 10_000)
const lastHour = Math.floor(asOf / 3_600_000)
const overview: Overview = {
  asOf,
  recent: [
    {bucket: lastRecent - 30, total: 99, flagged: 99},
    {bucket: lastRecent - 29, total: 4, flagged: 1},
    {bucket: lastRecent, total: 6, flagged: 2},
  ],
  trends: [{hour: lastHour - 5, total: 8, flagged: 3}],
  counts: {total: 0, flagged: 0, declines: 0},
  queue: 0, latest: [], alerts: [], bands: [], signals: [], segments: [],
}

describe('transaction activity bins', () => {
  it('builds the trailing 30 ten-second bins against the server snapshot time', () => {
    const points = activityPoints(overview, 0)
    expect(points).toHaveLength(30)
    expect(points[0]).toMatchObject({bucket: lastRecent - 29, total: 4, flagged: 1})
    expect(points[1]).toMatchObject({total: 0, flagged: 0})
    expect(points.at(-1)).toMatchObject({total: 6, flagged: 2})
    expect(points.reduce((total, point) => total + point.total, 0)).toBe(10)
  })

  it('uses hourly aggregates in each longer range', () => {
    for (const [period, count] of [[1, 6], [2, 12], [3, 24]]) {
      const points = activityPoints(overview, period)
      expect(points).toHaveLength(count)
      expect(points.at(-1)?.bucket).toBe(lastHour)
      expect(points.at(-6)).toMatchObject({total: 8, flagged: 3})
    }
  })
})
