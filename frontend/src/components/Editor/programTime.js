/** Program times as dates: the server sends ISO, dummy programs carry XMLTV ("YYYYMMDDHHMMSS +0000"). */
export function programDate(value) {
  const xmltv = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\s*([+-])(\d\d)(\d\d))?$/.exec(value || '');
  if (!xmltv) return new Date(value);
  const [, y, mo, d, h, mi, s, sign, oh, om] = xmltv;
  const offset = sign ? (sign === '-' ? -1 : 1) * (Number(oh) * 60 + Number(om)) : 0;
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s || 0) - offset * 60000);
}

/** "MM/DD HH:MM" on this computer's clock. */
export function formatProgramTime(value) {
  const date = programDate(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
