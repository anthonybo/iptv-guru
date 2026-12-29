/** player_api.php: what an Xtream app asks for. The fields' names and types are what those apps expect. */
const { ofList } = require('../../services/tvLists/channels');
const { programsFor, HOUR } = require('../../services/tvLists/programs');
const { guideIdOf, categoriesOf } = require('./shape');

const seconds = (d) => Math.floor(new Date(d).getTime() / 1000);
const stamp = (d) => new Date(d).toISOString().slice(0, 19).replace('T', ' '); // UTC, as server_info.timezone says
const base64 = (s) => Buffer.from(String(s || ''), 'utf8').toString('base64');

function account(req, list) {
  const [host, port] = String(req.get('host') || 'localhost').split(/:(?=\d+$)/);
  const now = new Date();
  return {
    user_info: {
      username: list.username, password: list.password, message: '', auth: 1, status: 'Active', exp_date: null,
      is_trial: '0', active_cons: '0', max_connections: '10', created_at: String(seconds(list.created_at)),
      allowed_output_formats: ['ts']
    },
    server_info: {
      url: host, port: port || '80', https_port: '443', server_protocol: 'http', rtmp_port: '0',
      timezone: 'UTC', timestamp_now: seconds(now), time_now: stamp(now)
    }
  };
}

const liveStreams = async (list, categoryId) => {
  const channels = await ofList(list);
  const categories = categoriesOf(channels);
  return channels.map((c) => ({
    num: c.number, name: c.name, stream_type: 'live', stream_id: c.id, stream_icon: c.logo || '',
    epg_channel_id: guideIdOf(c), added: String(seconds(list.created_at)), is_adult: '0',
    category_id: categories.get(c.category), custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0
  })).filter((c) => !categoryId || categoryId === '0' || c.category_id === String(categoryId));
};

async function listings(list, { stream_id: streamId, limit }, short) {
  const channel = (await ofList(list)).find((c) => String(c.id) === String(streamId));
  if (!channel) return { epg_listings: [] };
  const now = Date.now();
  const programs = (await programsFor([channel], short ? now : now - 6 * HOUR, now + 48 * HOUR)).get(channel.id);
  const some = short ? programs.slice(0, Math.min(100, parseInt(limit, 10) || 4)) : programs;
  return {
    epg_listings: some.map((p) => ({
      id: `${channel.id}${seconds(p.start)}`, epg_id: String(channel.id), title: base64(p.title), lang: 'en',
      start: stamp(p.start), end: stamp(p.stop), description: base64(p.description), channel_id: guideIdOf(channel),
      start_timestamp: String(seconds(p.start)), stop_timestamp: String(seconds(p.stop)),
      now_playing: p.start <= now && p.stop > now ? 1 : 0, has_archive: 0
    }))
  };
}

module.exports = async function playerApi(req, res) {
  const list = req.tvList;
  const { action } = req.query;
  if (!action) return res.json(account(req, list));
  if (action === 'get_live_categories') {
    return res.json([...categoriesOf(await ofList(list))].map(([category_name, category_id]) => ({ category_id, category_name, parent_id: 0 })));
  }
  if (action === 'get_live_streams') return res.json(await liveStreams(list, req.query.category_id));
  if (action === 'get_short_epg') return res.json(await listings(list, req.query, true));
  if (action === 'get_simple_data_table') return res.json(await listings(list, req.query, false));
  // Movies and series: none. Apps ask at sign-in, and one that gets anything but a list may stop there.
  return res.json([]);
};
