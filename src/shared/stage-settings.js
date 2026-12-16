// Stage settings are resolved as: workflow override -> project default -> built-in local mode.
// A missing field on a workflow entry means "inherit"; null artifactDir is an explicit opt-out.
export const DEFAULT_STAGE_MODEL = 'local:template';
const MODEL_PATTERN = /^[^:\s\0]+:[^\s\0]+$/u;

/** Validate a stage model identifier used by project defaults or a workflow entry. */
export function validStageModel(model) {
  return typeof model === 'string' && model.length > 0 && model.length <= 256 && model.trim() !== '' &&
    (model === DEFAULT_STAGE_MODEL || MODEL_PATTERN.test(model));
}

/** Return the effective project-level defaults for one stage definition. */
export function stageDefaultsFor(stageDefaults, stageId) {
  const value = stageDefaults && typeof stageDefaults === 'object' && Object.hasOwn(stageDefaults, stageId) && stageDefaults[stageId] && typeof stageDefaults[stageId] === 'object'
    ? stageDefaults[stageId]
    : null;
  return {
    model: value && typeof value.model === 'string' ? value.model : DEFAULT_STAGE_MODEL,
    artifactDir: value && value.artifactDir !== undefined ? value.artifactDir : null,
  };
}

/** Resolve what the host and UI should actually use for a workflow stage. */
export function effectiveStageSettings(entry, stageId, stageDefaults) {
  const defaults = stageDefaultsFor(stageDefaults, stageId);
  const modelInherited = !entry || entry.model === undefined;
  const artifactDirInherited = !entry || entry.artifactDir === undefined;
  return {
    model: modelInherited ? defaults.model : entry.model,
    artifactDir: artifactDirInherited ? defaults.artifactDir : entry.artifactDir,
    modelInherited,
    artifactDirInherited,
    defaultModel: defaults.model,
    defaultArtifactDir: defaults.artifactDir,
  };
}

/** Build a workflow entry from editable drafts, storing only values that differ from the defaults. */
export function withStageOverrides(entry, stageId, draft, stageDefaults) {
  const defaults = stageDefaultsFor(stageDefaults, stageId);
  const next = { ...entry };
  if (draft.model === defaults.model) delete next.model;
  else next.model = draft.model;
  const artifactDir = draft.artifactDir === undefined ? null : draft.artifactDir;
  if (artifactDir === defaults.artifactDir) delete next.artifactDir;
  else next.artifactDir = artifactDir;
  return next;
}
