/**
 * Outbox job that (re)builds LaviAgent's passages of the published handbook (payload
 * `{ versionId, force }`, ADR-0031). Written in the publish/restore transaction, apart
 * from `handbook.published`: a slow or failing embedding call never holds back the web
 * cache refresh or the team alert, and the outbox retries it (quota, 5xx).
 */
export const HANDBOOK_INDEX_JOB = "handbook.index";
