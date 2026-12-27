import { Router } from 'express';
import {
  exportRideHistoryCsv,
  type RideHistorySortField,
  type RideHistoryStore,
  type RideSummaryRecord,
} from '../storage/rideHistoryStore.js';

export function createRideHistoryRouter(rideHistoryStore: RideHistoryStore) {
  const router = Router();

  router.get('/', (req, res) => {
    const riderIdRaw = req.query.riderId;
    const riderId =
      typeof riderIdRaw === 'string' && /^\d+$/.test(riderIdRaw) ? Number(riderIdRaw) : undefined;
    const sortByRaw = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'date';
    const sortBy: RideHistorySortField =
      sortByRaw === 'distance' || sortByRaw === 'duration' || sortByRaw === 'np' || sortByRaw === 'tss'
        ? sortByRaw
        : 'date';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
    const summaries = rideHistoryStore.listSummaries({ riderId, sortBy, sortDir });
    const retention = rideHistoryStore.getRetentionStatus();
    res.json({ ok: true, summaries, retention });
  });

  router.get('/retention', (_req, res) => {
    res.json({ ok: true, retention: rideHistoryStore.getRetentionStatus() });
  });

  router.put('/retention', (req, res) => {
    const rawLimit = (req.body as { retentionLimit?: unknown } | undefined)?.retentionLimit;
    const limit = rawLimit === null || rawLimit === undefined ? null : Number(rawLimit);
    try {
      const retention = rideHistoryStore.setRetentionLimit(limit);
      return res.json({ ok: true, retention });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid retention limit' });
    }
  });

  router.post('/prune', (req, res) => {
    const confirm = Boolean((req.body as { confirm?: boolean } | undefined)?.confirm);
    try {
      const result = rideHistoryStore.pruneExcessRides(confirm);
      return res.json({ ok: true, deletedCount: result.deletedCount, retention: result.retentionStatus });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Confirmation required' });
    }
  });

  router.post('/', (req, res) => {
    const body = req.body as Partial<RideSummaryRecord> | undefined;
    if (
      !body ||
      typeof body.id !== 'string' ||
      typeof body.rideKey !== 'string' ||
      typeof body.startedAtMs !== 'number' ||
      typeof body.endedAtMs !== 'number' ||
      typeof body.activeDurationSec !== 'number'
    ) {
      return res.status(400).json({ ok: false, error: 'Invalid ride summary payload' });
    }
    const result = rideHistoryStore.saveSummary(body as RideSummaryRecord);
    return res.json({
      ok: true,
      summary: result.record,
      deduplicated: result.deduplicated,
      retention: result.retentionStatus,
    });
  });

  router.get('/export.csv', (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : null;
    const records = id ? [rideHistoryStore.getSummary(id)].filter((r): r is RideSummaryRecord => r !== null) : rideHistoryStore.listSummaries();
    const csv = exportRideHistoryCsv(records);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ride-history.csv"');
    res.send(csv);
  });

  router.get('/:id', (req, res) => {
    const summary = rideHistoryStore.getSummary(req.params.id);
    if (!summary) {
      return res.status(404).json({ ok: false, error: 'Ride summary not found' });
    }
    return res.json({ ok: true, summary });
  });

  router.delete('/:id', (req, res) => {
    const deleted = rideHistoryStore.deleteSummary(req.params.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: 'Ride summary not found' });
    }
    return res.json({ ok: true, deletedId: req.params.id });
  });

  return router;
}
