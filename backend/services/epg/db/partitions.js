const logger = require('../../../config/logger');
const { pool } = require('../../postgresService');

// ============================================================================
// epg_programs partition lifecycle (post-migration 034)
//
// After migration 034 epg_programs is LIST-partitioned by source_id. Each
// EPG source needs its own partition table (epg_programs_p_<source_id>)
// provisioned before any row can land in it; otherwise rows fall into the
// DEFAULT partition and the per-source TRUNCATE optimisation can't apply.
//
// Both helpers are no-ops on databases that haven't run migration 034 yet
// (epg_programs is still a regular table → CREATE TABLE PARTITION OF
// would error). The guard checks pg_class.relkind = 'p'.
// ============================================================================

const PARTITION_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;

async function isProgramsPartitioned() {
  const r = await pool.query(
    `SELECT 1 FROM pg_class WHERE relname = 'epg_programs' AND relkind = 'p'`
  );
  return r.rows.length > 0;
}

async function ensureProgramsPartition(sourceId) {
  if (!sourceId || typeof sourceId !== 'string') return null;
  if (!PARTITION_KEY_RE.test(sourceId)) {
    logger.warn(`[ensureProgramsPartition] sourceId "${sourceId}" fails identifier safety check; falling through to DEFAULT partition`);
    return null;
  }
  if (!(await isProgramsPartitioned())) return null;
  const partitionName = `epg_programs_p_${sourceId}`;
  const exists = await pool.query(
    `SELECT 1 FROM pg_class WHERE relname = $1 AND relkind = 'r'`,
    [partitionName]
  );
  if (exists.rows.length > 0) return partitionName;
  // sourceId is hex-safe per regex above; LIST partition values can't
  // be supplied as bind parameters so direct interpolation is the
  // documented pattern (see migration 034 step 5).
  await pool.query(
    `CREATE TABLE "${partitionName}" PARTITION OF epg_programs FOR VALUES IN ('${sourceId}')`
  );
  logger.info(`[epg] created partition ${partitionName} for source ${sourceId}`);
  return partitionName;
}

async function dropProgramsPartition(sourceId) {
  if (!sourceId || typeof sourceId !== 'string') return;
  if (!PARTITION_KEY_RE.test(sourceId)) return;
  if (!(await isProgramsPartitioned())) return;
  const partitionName = `epg_programs_p_${sourceId}`;
  await pool.query(`DROP TABLE IF EXISTS "${partitionName}"`);
}

module.exports = {
  ensureProgramsPartition,
  dropProgramsPartition,
  isProgramsPartitioned
};
