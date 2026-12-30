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
  tvServer: () => body(apiClient.get('/tv-server')),
  tvServerLog: () => body(apiClient.get('/tv-server/log')),
  tvServerDo: (what, options) => body(apiClient.post(`/tv-server/${what}`, options)), // install, on, off, restart, uninstall, forget
  sent: () => body(apiClient.get('/tv-lists/sent')), // whether the TV server has the latest
  addLogin: (id, login) => body(apiClient.post(at(id, '/logins'), login)),
  changeLogin: (id, loginId, login) => body(apiClient.patch(at(id, `/logins/${loginId}`), login)),
  removeLogin: (id, loginId) => body(apiClient.delete(at(id, `/logins/${loginId}`))),
  available: (id) => body(apiClient.get(at(id, '/available'))),
  alwaysOn: (id, genre) => body(apiClient.get(at(id, '/always-on'), { params: { genre } })), // without a genre: which there are
  add: (id, channels) => body(apiClient.post(at(id, '/channels'), { channels })),
  removeChannels: (id, ids) => body(apiClient.post(at(id, '/remove'), { ids })),
  order: (id, ids, move) => body(apiClient.put(at(id, '/order'), { ids, move })),
  category: (id, change) => body(apiClient.post(at(id, '/category'), change)),
  channel: (id, channelId, changes) => body(apiClient.patch(at(id, `/channels/${channelId}`), changes)),
  feeds: (id, channelId) => body(apiClient.get(at(id, `/channels/${channelId}/feeds`))),
  guide: (id) => body(apiClient.get(at(id, '/guide'))),
  lineup: () => body(apiClient.get('/guide/lineup', { params: { hours: 4 } })), // the size the server keeps ready
  guideFeeds: (id, key) => body(apiClient.get(at(id, '/available/feeds'), { params: { key } })), // best first, as this list plays them
  guideSearch: (query, signal) => body(apiClient.get('/epg/search', { params: { query }, signal })),
};
export default api;
export const errorText = (e) => e?.response?.data?.error || e?.message || 'Something went wrong';
