import {describe, expect, it} from 'vitest'
import {activityPoints, widerPeriod} from './Dashboard'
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
  it('offers only a populated wider range and does not move older activity into view', () => {
    const quiet = {...overview,recent:[],trends:[{hour:lastHour-15,total:10,flagged:1}]}
    expect(widerPeriod(quiet,0)).toBe(3)
    expect(widerPeriod(quiet,2)).toBe(3)
    expect(widerPeriod(quiet,3)).toBe(-1)
    expect(widerPeriod({...quiet,trends:[]},0)).toBe(-1)
    expect(activityPoints(quiet,0).every(point=>!point.total)).toBe(true)
  })

  it('labels actual flagged and allowed counts without including future buckets', () => {
    const points = activityPoints({...overview,recent:[
      {bucket:lastRecent,total:1,flagged:1},{bucket:lastRecent+1,total:12,flagged:2},
    ]},0)
    expect(points.at(-1)?.label).toContain('1 payment · 1 flagged')
    expect(points.reduce((n,p)=>n+p.total,0)).toBe(1)
  })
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
