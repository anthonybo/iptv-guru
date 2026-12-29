import apiClient from '../../utils/apiClient';

const at = (id, rest = '') => `/tv-lists/${id}${rest}`;
const body = (request) => request.then((r) => r.data);

/** /api/tv-lists: the user's own channel lists. */
const api = {
  lists: () => body(apiClient.get('/tv-lists')),
  create: (list) => body(apiClient.post('/tv-lists', list)),
  bringOver: () => body(apiClient.post('/tv-lists/bring-over')),
  open: (id) => body(apiClient.get(at(id))),
  update: (id, changes) => body(apiClient.patch(at(id), changes)),
  remove: (id) => body(apiClient.delete(at(id))),
  available: (id) => body(apiClient.get(at(id, '/available'))),
  add: (id, channels) => body(apiClient.post(at(id, '/channels'), { channels })),
  removeChannels: (id, ids) => body(apiClient.post(at(id, '/remove'), { ids })),
  order: (id, ids, move) => body(apiClient.put(at(id, '/order'), { ids, move })),
  category: (id, change) => body(apiClient.post(at(id, '/category'), change)),
  channel: (id, channelId, changes) => body(apiClient.patch(at(id, `/channels/${channelId}`), changes)),
  feeds: (id, channelId) => body(apiClient.get(at(id, `/channels/${channelId}/feeds`))),
  guideSearch: (query, signal) => body(apiClient.get('/epg/search', { params: { query }, signal })),
};
export default api;
export const errorText = (e) => e?.response?.data?.error || e?.message || 'Something went wrong';
