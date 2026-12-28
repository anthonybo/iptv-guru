import apiClient from '../utils/apiClient';

/** Per-login UI choices (backend routes/uiPrefs.js): small JSON values by key. */
const uiPrefsService = {
  async get(key) {
    const res = await apiClient.get(`/ui-prefs/${encodeURIComponent(key)}`);
    return res.data?.value ?? null;
  },
  async set(key, value) {
    const res = await apiClient.put(`/ui-prefs/${encodeURIComponent(key)}`, { value });
    return res.data?.value ?? null;
  },
};

export default uiPrefsService;
