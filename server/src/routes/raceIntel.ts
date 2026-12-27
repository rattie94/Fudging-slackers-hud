import express from 'express';
import type { ChaseEngine } from '../chase/engine.js';
import type { RaceIntelEngine } from '../chase/raceIntelEngine.js';
import { getRequestAuthRole } from '../security/apiSecurity.js';
import type { RaceIntelStore } from '../storage/raceIntelStore.js';

export function createRaceIntelRouter(
  engine: ChaseEngine,
  raceIntel: RaceIntelEngine,
  raceStore: RaceIntelStore
): express.Router {
  const router = express.Router();

  router.get('/live', (_req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const snapshot = raceIntel.processTelemetry(engine.getTelemetry());
    res.json(snapshot);
  });

  router.get('/sessions', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50;
    const sessions = raceStore.listSessions(limit);
    res.json({ sessions });
  });

  router.get('/sessions/:id', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const id = req.params.id;
    if (!id || id.length > 80 || /[^a-zA-Z0-9_-]/.test(id)) {
      res.status(400).json({ error: 'Invalid session id' });
      return;
    }
    const session = raceStore.getSession(id);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const samples = raceStore.getChaseSamples(id);
    const events = raceStore.getChaseEvents(id);
    res.json({ session, samples, events });
  });

  router.get('/sessions/:id/export', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role cannot export session history' });
      return;
    }
    const id = req.params.id;
    if (!id || id.length > 80 || /[^a-zA-Z0-9_-]/.test(id)) {
      res.status(400).json({ error: 'Invalid session id' });
      return;
    }
    const format = String(req.query.format ?? 'json').toLowerCase();
    if (format === 'csv') {
      const session = raceStore.getSession(id);
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const csv = raceStore.exportSessionsCsv([session]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.csv"`);
      res.send(csv);
      return;
    }
    if (format === 'json') {
      const jsonText = raceStore.exportSessionJson(id);
      if (!jsonText) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.json"`);
      res.send(jsonText);
      return;
    }
    res.status(400).json({ error: 'Unsupported export format; use json or csv' });
  });

  router.post('/sessions/:id/finish', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role is read-only' });
      return;
    }
    const active = raceIntel.finalizeActiveSession();
    if (!active || active.id !== req.params.id) {
      const existing = raceStore.getSession(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json({ session: existing });
      return;
    }
    res.json({ session: active });
  });

  router.post('/preferences', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role is read-only' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = raceIntel.updatePreferences(body);
    res.json({ success: true, preferences: updated });
  });

  return router;
}
