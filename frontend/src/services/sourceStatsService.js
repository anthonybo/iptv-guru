import apiClient from '../utils/apiClient';

/** Per-account content counts and Top accounts scores (backend routes/sourceStats.js). */
const sourceStatsService = {
  async get({ signal } = {}) {
    const res = await apiClient.get('/source-stats', { signal });
    return res.data;
  },
};

export default sourceStatsService;
