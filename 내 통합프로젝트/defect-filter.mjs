export function keepDefectRecord({type, reason}) {
  const label = String(type?.trim() || reason?.split('·', 1)[0] || '')
    .normalize('NFKC').toLowerCase().replace(/[\s.]+/g, '');
  return !/^(?:탑&?앤드|양산(?:trial|트라이얼))(?:불량)?$/.test(label);
}
