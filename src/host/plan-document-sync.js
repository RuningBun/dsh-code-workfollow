// Keep the workflow plan snapshot in step with a plan Markdown file that was
// explicitly synced/updated inside the project. Never follows links or accepts
// silently truncated snapshots; read failures leave the saved workflow untouched.
import { snapshotArtifact } from '../../artifact-review.js';
import { historyOp } from './history-store.js';

export async function syncArchivedPlanDocuments(dir, record) {
  if (!record || record.version !== 2 || !record.state?.entries || !Array.isArray(record.state.flow?.stages)) return record;
  let changed = false;
  const entries = { ...record.state.entries };
  for (const stage of record.state.flow.stages) {
    if (stage.capability !== 'plan') continue;
    const entry = entries[stage.instanceId];
    const document = entry?.document;
    // Manual imports stay authoritative over automatic capture/syncing.
    if (!document || document.manualImport === true || typeof document.path !== 'string' || !document.path) continue;
    let snapshot;
    try { snapshot = await snapshotArtifact(dir, document.path); } catch { continue; }
    if (!snapshot.text.trim() || snapshot.text === document.rendered) continue;
    entries[stage.instanceId] = {
      ...entry,
      // New plan content needs a fresh human approval even if the old text was approved.
      status: 'review',
      document: { ...document, path: snapshot.path, rendered: snapshot.text },
    };
    changed = true;
  }
  if (!changed) return record;
  try {
    return await historyOp(dir, 'save', { id: record.id, revision: record.revision, state: { ...record.state, entries } });
  } catch {
    // A concurrent workflow write wins; the next read/poll will compare again.
    return record;
  }
}
