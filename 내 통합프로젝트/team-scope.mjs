export const teams = Object.freeze([
  ...[1,2,3,4].map(number=>({id:'dangjin-'+number,factory:'당진공장',department:'당진생산'+number+'반',number})),
  ...[1,2,3].map(number=>({id:'hwaseong-'+number,factory:'화성공장',department:'화성생산'+number+'반',number}))
].map(Object.freeze));

export const defaultTeam = teams[0];
export const findTeam = id=>teams.find(team=>team.id===id);
export const teamLabel = team=>team.factory+' 생산'+team.number+'반';

// Each input is a single team's production snapshot for one work day.
export function productionUnits(teamId, day, rows) {
  if (teamId !== 'dangjin-4' || !day) return rows;
  const units = new Map();
  const unitOf = row => {
    const unit = String(row.unit ?? '').trim();
    return unit === '단위 미표시' ? '' : unit;
  };
  for (const row of rows) {
    if (!row.code?.trim() || (row.day && row.day !== day)) continue;
    const unit = unitOf(row);
    if (!unit) continue;
    if (!units.has(row.code)) units.set(row.code,new Set());
    units.get(row.code).add(unit);
  }
  return rows.map(row => {
    const known = units.get(row.code);
    if ((row.day && row.day !== day) || unitOf(row) || known?.size !== 1 || !known.has('EA')) return row;
    return {...row,unit:'EA',unitInferred:true};
  });
}

export function keepDefectRecord({type, reason}) {
  const label = String(type?.trim() || reason?.split('·', 1)[0] || '')
    .normalize('NFKC').toLowerCase().replace(/[\s.]+/g, '');
  return !/^(?:탑&?앤드|양산(?:trial|트라이얼))(?:불량)?$/.test(label);
}

// Older running servers can still return unfiltered snapshots.
export function scopedDefects(report) {
  const rows=report.rows.filter(keepDefectRecord);
  if(rows.length===report.rows.length) return report;
  const sums=new Map();
  for(const {unit,quantity} of rows) sums.set(unit,(sums.get(unit) ?? 0)+quantity);
  return {...report,rows,totals:Object.fromEntries(sums)};
}
