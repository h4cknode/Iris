// An operator can request fresh analysis. This never accepts a prior decision.
import {Database} from "bun:sqlite";
if(process.env.TEAM_LAB!=="1")throw Error("Team lab only");
const db=new Database("/state/desk.db");
db.transaction(()=>{
  const row=db.query("SELECT request FROM pilot WHERE phase='blocked' AND tested IS NULL AND draft IS NULL").get();
  if(!row||db.query("SELECT 1 FROM previous_reviews WHERE request=?").get(row.request))
    throw Error("No eligible analysis to repeat");
  const args=[row.request];
  if(!db.query("INSERT INTO previous_reviews SELECT * FROM team_runs WHERE role='analyst' AND request=? AND decision='block'").run(...args).changes)
    throw Error("An analyst block is required");
  db.query("DELETE FROM team_runs WHERE role='analyst' AND request=?").run(...args);
  db.query("UPDATE pilot SET phase='retry-analysis' WHERE request=?").run(...args);
}).immediate();
console.log("Requested an independent analyst reassessment.");
