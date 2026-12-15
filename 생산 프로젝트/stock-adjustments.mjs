import {rowWorkCenters,workCenterCode} from './store.mjs';

export function allocateEs100Stock(rows) {
  const lots = new Map();
  for (const row of rows) {
    const center = rowWorkCenters(row);
    if (center.length!==1 || row.unit!=='EA') continue;
    const main = row.code==='H28600-ES100' && workCenterCode(center[0])==='153K30';
    const half = row.code==='H28600-ES100_H' && workCenterCode(center[0])==='153K31';
    if (!main && !half) continue;
    const pair = lots.get(row.day) ?? {};
    pair[main ? 'main' : 'half'] = row;
    lots.set(row.day,pair);
  }
  for (const {main,half} of lots.values()) {
    if (!main || !half || ![main.openingStock,main.targetDelivery,half.openingStock,half.targetDelivery].every(Number.isFinite)) continue;
    const transfer = Math.min(main.openingStock-main.targetDelivery,half.targetDelivery-half.openingStock);
    if (transfer<=0) continue;
    main.sharedStockAdjustment = -transfer;
    half.sharedStockAdjustment = transfer;
    if (Number.isFinite(main.quantity)) main.quantity -= transfer;
    if (Number.isFinite(half.quantity)) half.quantity += transfer;
  }
}

export function verifiedComponentStock(row,suppliers) {
  // A supplier row is a view of warehouse stock, not an extra inventory bucket.
  const stock = suppliers[0];
  const covered = stock && row.total===null && Number.isFinite(row.required) &&
    Number.isFinite(row.raw) && row.raw>=0 && Number.isFinite(stock.line) && stock.line>=0 &&
    (row.line===null || row.line===stock.line) &&
    Number.isFinite(stock.quantity) && stock.quantity>=stock.line+row.raw &&
    suppliers.every(entry=>entry.raw===row.raw && entry.line===stock.line && entry.quantity===stock.quantity)
    ? {line:stock.line,raw:row.raw,quantity:stock.line+row.raw} : null;
  return covered && covered.quantity>=row.required ? covered : null;
}
