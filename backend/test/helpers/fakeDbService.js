/**
 * In-memory stand-in for epgDatabaseService, for parser tests.
 *
 * parseSinglePassStreaming takes its dbService by injection, so the streaming
 * ingestion path can be tested end-to-end with no Postgres.
 *
 * `latencyMs` matters: the channel flush is asynchronous, and a parser that
 * registers channel ids only after that write resolves will misclassify every
 * programme parsed while the write is in flight. A zero-latency fake would hide
 * that class of bug, so tests use a non-zero latency on purpose.
 */
function createFakeDbService({ latencyMs = 5, failOn = null } = {}) {
  const savedChannels = [];
  const savedPrograms = [];
  const calls = { saveChannels: 0, savePrograms: 0 };

  const delay = () =>
    latencyMs > 0
      ? new Promise((resolve) => setTimeout(resolve, latencyMs))
      : Promise.resolve();

  return {
    async saveChannels(batch) {
      calls.saveChannels++;
      await delay();
      if (failOn === 'saveChannels') throw new Error('saveChannels failed (injected)');
      savedChannels.push(...batch);
      return batch.length;
    },

    async savePrograms(batch) {
      calls.savePrograms++;
      await delay();
      if (failOn === 'savePrograms') throw new Error('savePrograms failed (injected)');
      savedPrograms.push(...batch);
      return batch.length;
    },

    // Post-034 partition helper. Returning null makes the caller take the
    // DELETE fallback, which is the safe path for a fake.
    async ensureProgramsPartition() {
      return null;
    },

    // Inspection surface for assertions
    get channels() { return savedChannels; },
    get programs() { return savedPrograms; },
    get calls() { return calls; },
    channelIds() { return savedChannels.map((c) => c.id); },
    programIds() { return savedPrograms.map((p) => p.id); }
  };
}

module.exports = { createFakeDbService };
