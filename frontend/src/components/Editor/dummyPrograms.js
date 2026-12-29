/**
 * A guide for a channel that has none: seven days of three-hour blocks under its own name.
 */
export function buildDummyPrograms(channel) {
  const dummyPrograms = [];
  const now = new Date();

  // Generate 7 days of 3-hour blocks
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour += 3) {
      const startDate = new Date(now);
      startDate.setDate(startDate.getDate() + day);
      startDate.setHours(hour, 0, 0, 0);

      const stopDate = new Date(startDate);
      stopDate.setHours(stopDate.getHours() + 3);

      // Format as XMLTV timestamp: YYYYMMDDHHMMSS +TZTZ
      const formatXmltvTime = (date) => {
        const pad = (n) => String(n).padStart(2, '0');
        const year = date.getUTCFullYear();
        const month = pad(date.getUTCMonth() + 1);
        const dayNum = pad(date.getUTCDate());
        const hours = pad(date.getUTCHours());
        const minutes = pad(date.getUTCMinutes());
        const seconds = pad(date.getUTCSeconds());
        return `${year}${month}${dayNum}${hours}${minutes}${seconds} +0000`;
      };

      dummyPrograms.push({
        channel_id: channel.epg_channel_id || `dummy_${channel.iptv_channel_id}`,
        title: channel.name || channel.iptv_channel_name,
        start: formatXmltvTime(startDate),
        stop: formatXmltvTime(stopDate),
        description: `Streaming on ${channel.name || channel.iptv_channel_name}`,
        category: channel.group_title || 'Live TV'
      });
    }
  }

  return dummyPrograms;
}
