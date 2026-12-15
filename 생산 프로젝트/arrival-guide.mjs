// Join saved, read-only purchase-query observations to current shortage items.
// A missing observation is "not checked", never a negative ERP query result.
export function arrivalGuide(stock,verification,day,team) {
  const applicable = verification?.day===day && verification?.team===team;
  return (stock?.rows ?? []).filter(row=>row.shortage>0).map(row=>{
    const check = applicable ? verification.items?.find(item=>item.code===row.code) : null;
    const deliveries = check?.status==='found' ? (check.deliveries ?? []).filter(item=>
      item.day===day && item.code===row.code && item.unit===row.unit &&
      item.supplier && item.deliveryNo && Number.isFinite(item.quantity) && item.quantity>=0) : [];
    const status = check?.status==='error' ? 'error' : deliveries.length ? 'found' :
      check?.status==='not-found' ? 'not-found' : 'not-checked';
    return {...row,status,deliveries,checkedAt:check?.checkedAt ?? null,
      message:status==='error' ? check.message || '조회 실패' : '',
      statementQuantity:deliveries.length ? deliveries.filter(item=>item.receiptStatus==='미입고').reduce((sum,item)=>sum+item.quantity,0) : null};
  });
}
