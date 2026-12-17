import { DatabaseSync } from 'node:sqlite';

export function previousDay(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600000 - 86400000).toISOString().slice(0, 10);
}

export function isCalendarDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = new Date(value+'T00:00:00Z');
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0,10) === value;
}

export function aggregate(rows) {
  const totals = new Map();
  for (const {unit, quantity} of rows) if (Number.isFinite(quantity)) totals.set(unit, (totals.get(unit) ?? 0) + quantity);
  return Object.fromEntries(totals);
}

export function rowWorkCenters(row) {
  return row.workCenter ? [row.workCenter] : row.workCenters ?? [];
}

export function workCenterCode(label) {
  return label.split(':')[0].trim();
}

export class Store {
  constructor(path, mapSnapshot = null) {
    this.mapSnapshot = mapSnapshot;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS snapshots (
        day TEXT PRIMARY KEY, updated TEXT NOT NULL, count INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS verified_opening (
        day TEXT NOT NULL, code TEXT NOT NULL, unit TEXT NOT NULL, quantity REAL NOT NULL,
        source_day TEXT NOT NULL, PRIMARY KEY(day,code,unit)
      );
      CREATE TABLE IF NOT EXISTS attempts (
        id INTEGER PRIMARY KEY CHECK (id = 1), day TEXT NOT NULL,
        updated TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS refresh_lock (
        id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL, expires INTEGER NOT NULL
      );
    `);
  }
  claim(token) {
    const now = Date.now();
    const owner = this.db.prepare('SELECT token FROM refresh_lock WHERE id=1').get();
    const pid = Number(owner?.token.split(':')[0]);
    if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') this.db.prepare('DELETE FROM refresh_lock WHERE token=?').run(owner.token);
        else throw error;
      }
    }
    return this.db.prepare(`
      INSERT INTO refresh_lock VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET token=excluded.token, expires=excluded.expires
      WHERE refresh_lock.expires < ?
    `).run(token, now + 900000, now).changes === 1;
  }
  release(token) {
    this.db.prepare('DELETE FROM refresh_lock WHERE token=?').run(token);
  }
  renew(token) {
    if (!this.db.prepare('UPDATE refresh_lock SET expires=? WHERE token=?').run(Date.now()+900000,token).changes) {
      throw new Error('ERP 갱신 잠금을 유지할 수 없습니다.');
    }
  }
  attempt(day, timestamp, status, message) {
    this.db.prepare('INSERT OR REPLACE INTO attempts VALUES (1, ?, ?, ?, ?)').run(day,timestamp,status,message);
  }
  applyVerifiedOpening(day, rows) {
    const checked = this.db.prepare('SELECT code,unit,quantity,source_day FROM verified_opening WHERE day=?').all(day);
    const byItem = new Map(checked.map(row=>[JSON.stringify([row.code,row.unit]),row]));
    return rows.map(row=>{
      const verified = byItem.get(JSON.stringify([row.code,row.unit]));
      if (!verified || !Number.isFinite(row.production) || !Number.isFinite(row.delivery)) return row;
      const openingStock = verified.quantity;
      return {...row,openingStock,openingSource:'창고별 수불집계',openingSourceDay:verified.source_day,
        quantity:openingStock+row.production-row.delivery};
    });
  }
  recordVerifiedOpening({day,code,unit,quantity,sourceDay}) {
    if (!isCalendarDay(day) || !isCalendarDay(sourceDay) ||
        Date.parse(day)-Date.parse(sourceDay)!==86400000 || !code || !unit || !Number.isFinite(quantity)) {
      throw new Error('수불집계 확인 정보가 올바르지 않습니다.');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const snapshot = this.db.prepare('SELECT payload FROM snapshots WHERE day=?').get(day);
      if (!snapshot) throw new Error('해당 기준일 재고 스냅샷이 없습니다.');
      const rows = JSON.parse(snapshot.payload);
      const matching = rows.filter(row=>row.code===code && row.unit===unit);
      if (matching.length!==1 || !Number.isFinite(matching[0].production) || !Number.isFinite(matching[0].delivery)) {
        throw new Error('해당 품번의 재고 계산을 확인할 수 없습니다.');
      }
      this.db.prepare('INSERT OR REPLACE INTO verified_opening VALUES (?,?,?,?,?)').run(day,code,unit,quantity,sourceDay);
      const updated = this.applyVerifiedOpening(day,rows);
      this.db.prepare('UPDATE snapshots SET payload=? WHERE day=?').run(JSON.stringify(updated),day);
      this.db.exec('COMMIT');
      return updated.find(row=>row.code===code && row.unit===unit);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  success(day, rows, message = '') {
    const timestamp = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?, ?)').run(day,timestamp,rows.length,JSON.stringify(this.applyVerifiedOpening(day,rows)));
      this.attempt(day,timestamp,'ok',message);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  failure(day, message) {
    this.attempt(day,new Date().toISOString(),'error',message);
  }
  snapshotDaysBefore(day) {
    return this.db.prepare('SELECT day FROM snapshots WHERE day < ? AND count > 0 ORDER BY day DESC')
      .all(day).map(row=>row.day);
  }
  report(from, to, item = '') {
    const latest = this.db.prepare('SELECT day, updated, count FROM snapshots ORDER BY day DESC LIMIT 1').get();
    const attempt = this.db.prepare('SELECT day, updated, status, message FROM attempts').get();
    const snapshots = this.db.prepare('SELECT day, updated, count, payload FROM snapshots WHERE day BETWEEN ? AND ? ORDER BY day').all(from,to);
    const rows = snapshots.flatMap(snapshot => {
      const raw = JSON.parse(snapshot.payload);
      const items = this.mapSnapshot ? this.mapSnapshot(snapshot.day,raw) : raw;
      return items.map(row => ({day:snapshot.day,...row}));
    })
      .filter(row => [row.code,row.name,row.model,...rowWorkCenters(row)].join(' ').toLocaleLowerCase().includes(item.toLocaleLowerCase()));
    return {latest, attempt, rows, days:snapshots.map(({day,updated,count}) => ({day,updated,count}))};
  }
}
