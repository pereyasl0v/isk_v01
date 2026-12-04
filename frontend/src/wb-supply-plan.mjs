export function wbSupplyPlan(row, observedDays, supplyDays, leadDays) {
 const rate = observedDays > 0 && row.orders > 0 ? row.orders / observedDays : null;
 if (rate === null || !Number.isFinite(row.stock)) {
  return {...row, rate, daysLeft:null, required:null, runsOutBeforeDelivery:false};
 }
 const daysLeft = row.stock / rate;
 const stockOnArrival = Math.max(0, row.stock - rate * leadDays);
 const required = Math.max(0, Math.ceil(rate * supplyDays - stockOnArrival - 1e-9));
 return {...row, rate, daysLeft, required, runsOutBeforeDelivery:daysLeft <= leadDays && required > 0};
}
