// app/server/src/routes/office.ts
// Data for the Office dashboard theme.
import { Hono } from 'hono'
import type { EventStore } from '../storage/types'
import { apiError } from '../errors'
import { buildOfficeSnapshot } from '../services/office-snapshot'

type Env = { Variables: { store: EventStore } }

const router = new Hono<Env>()

router.get('/office/snapshot', async (c) => {
  const since = Number(c.req.query('since'))
  if (!Number.isFinite(since) || since < 0) {
    return apiError(c, 400, 'since must be a non-negative epoch time in milliseconds')
  }
  const { sessions, agents } = await c.get('store').getOfficeRows(since)
  return c.json(buildOfficeSnapshot(sessions, agents, Date.now()))
})

export default router
