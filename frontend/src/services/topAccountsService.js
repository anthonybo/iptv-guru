import apiClient from '../utils/apiClient';

/** Top accounts (backend routes/topAccounts.js). */
const topAccountsService = {
  async get({ n = 5, spread = true } = {}, { signal } = {}) {
    const res = await apiClient.get(`/top-accounts?n=${n}${spread ? '' : '&spread=0'}`, { signal });
    return res.data;
  },

  /** Keep stream tests on the server: { [sourceId]: { passed, tested, testedAt, diagnostics } }. */
  async saveTests(tests, origin = 'browser') {
    if (!tests || !Object.keys(tests).length) return { saved: 0 };
    const res = await apiClient.post('/top-accounts/tests', { origin, tests });
    return res.data;
  },
};

export default topAccountsService;
