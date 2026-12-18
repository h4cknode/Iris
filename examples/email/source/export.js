import {shipments} from "./shipments.js";

// Shipments → Select range → Export CSV. Positions start at one, both endpoints included.
export const MAX_ROWS = 500;

export async function exportCSV(selection,first=1,last=selection.length,base) {
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>selection.length)
    throw Error("Invalid shipment range");
  const ids=selection.slice(first-1,last);
  if(ids.length>MAX_ROWS)throw Error("Export limit exceeded");
  const {rows}=await shipments(ids,base);
  return ["shipment_id,tracking",...rows.map(row=>row.id+","+row.tracking)].join("\n");
}
