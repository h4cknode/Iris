import {test,expect} from "bun:test";
import {Database} from "bun:sqlite";
import {init,enroll,question,subject,exportBaseline} from "./workflow.js";
import {matches,regressionReport} from "./release.js";
import {mkdtempSync,copyFileSync,writeFileSync,readFileSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";

test("only a real export failure and the same passing tests authorize a regression",()=>{
  const cwd=mkdtempSync(tmpdir()+"/relay-tests-");
  try{
    for(const file of ["export.js","shipments.js"])copyFileSync(import.meta.dir+"/source/"+file,cwd+"/"+file);
    const run=source=>{
      const report=cwd+"/report.xml";
      rmSync(report,{force:true});
      writeFileSync(cwd+"/regression.test.js",source);
      const child=Bun.spawnSync([process.execPath,"test","--reporter=junit","--reporter-outfile",report,"./regression.test.js"],{cwd});
      return {exitCode:child.exitCode,interrupted:false,log:child.stderr.toString(),
        junit:existsSync(report)?readFileSync(report,"utf8"):null};
    };
    const suite=`import {test,expect} from "bun:test";
      import {exportCSV} from "./export.js";
      test("full selection",async()=>{expect(await exportCSV(Array(2000))).toBe("complete")});`;
    const broken=run(suite.replace("{exportCSV}","{exportCSV,LOOKUP_BATCH}").replace("Array(2000)","Array(LOOKUP_BATCH)"));
    expect(broken.log).toContain("LOOKUP_BATCH");
    expect(()=>regressionReport(broken)).toThrow("original");
    const unrelated=run(suite.replace("await exportCSV(Array(2000))","'wrong'"));
    expect(()=>regressionReport(unrelated)).toThrow("original");
    const red=run(suite);
    const before=regressionReport(red);
    expect(before.reproduced).toBe(1);
    for(const change of [{junit:null},{junit:"<bad>"},{exitCode:0},{interrupted:true}]){
      expect(()=>regressionReport({...red,...change})).toThrow("original");
    }
    expect(()=>regressionReport(red,before.names)).toThrow("candidate");
    writeFileSync(cwd+"/export.js",'export async function exportCSV(){return "complete"}');
    const green=run(suite);
    expect(regressionReport(green,before.names).failed).toBe(0);
    expect(()=>regressionReport(green)).toThrow("original");
    expect(()=>regressionReport(run(suite.replace("full selection","other")),before.names)).toThrow("candidate");
    expect(()=>regressionReport(run(suite+'test.skip("missing",()=>{})'),before.names)).toThrow("candidate");
  }finally{rmSync(cwd,{recursive:true,force:true})}
});

test("quote an export limit only from consistent, adjacent pre-release measurements",()=>{
  const ok=n=>({version:"base",count:n,complete:true,rows:n,uniqueIDs:n});
  const cap=n=>({version:"base",count:n,complete:false,rows:0,error:"Export limit exceeded"});
  const failure=cap(2000);
  expect(exportBaseline([ok(500),cap(501),failure])).toEqual({maxRows:500});
  expect(exportBaseline([failure,cap(124),ok(123)])).toEqual({maxRows:123});
  for(const data of [[ok(500),cap(501)], [{...failure,version:"new"}], [{...failure,error:"Timeout"}]])
    expect(exportBaseline(data)).toBeNull();
  for(const data of [[],[ok(499),cap(501)],[{...ok(500),uniqueIDs:499},cap(501)],
    [ok(500),{...cap(501),version:"new"}],[ok(500),cap(501),ok(502)]])
    expect(exportBaseline([failure,...data])).toEqual({maxRows:null});
});

test("only the armed, original synthetic message can authorize one lab release",()=>{
  const db=new Database(":memory:");
  try{
    init(db);
    db.exec(`CREATE TABLE cases(ticket,sender,subject,question,state,mid);
      CREATE TABLE case_policy(request_id,review);
      CREATE TABLE case_scope(request_id,thread_id);
      INSERT INTO pilot(mid) VALUES('armed');
      INSERT INTO case_scope VALUES(7,7);
      INSERT INTO case_policy VALUES(7,NULL);`);
    const add=db.query("INSERT INTO cases VALUES(7,?,?,?,?,?)");
    const original=["alice@iris.test",subject,question,"working","armed"];
    for(const [index,value] of [[0,"ben@iris.test"],[1,"changed"],[2,"changed"],[3,"manual"],[4,"other"]]){
      const row=[...original];
      row[index]=value;
      add.run(...row);
      expect(enroll(db,7)).toBe(false);
      db.exec("DELETE FROM cases");
    }
    add.run(...original);
    db.exec("UPDATE case_policy SET review='Restricted'");
    expect(enroll(db,7)).toBe(false);
    db.exec("UPDATE case_policy SET review=NULL; UPDATE case_scope SET thread_id=6");
    expect(enroll(db,7)).toBe(false);
    db.exec("UPDATE case_scope SET thread_id=7");
    expect(enroll(db,7)).toBe(true);
    expect(enroll(db,7)).toBe(false);
  }finally{db.close()}
});

test("the external CSV check detects swapped codes, silent truncation and duplicates",()=>{
  const header="shipment_id,tracking\n";
  const csv=header+"2,TRK-000002\n1,TRK-000001";
  expect(matches(csv,[2,1])).toBe(true);
  expect(matches(csv,[1,2])).toBe(false);
  expect(matches(csv,[2,1,3])).toBe(false);
  expect(matches(csv.replace("000002","000001"),[2,1])).toBe(false);
  expect(matches(csv+"\n1,TRK-000001",[2,1])).toBe(false);
});

import {validCheck} from "./workflow.js";
import {initializeMeter,limits,phaseTools,reserve} from "./limits.js";
test("only support can close after a live check, then notify",()=>{
  for(const state of ["engineering","claimed","tested","deployed","review","failed","privacy","inbound"]){
    expect(phaseTools(state)).not.toContain("close_ticket");
    expect(phaseTools(state)).not.toContain("notify_customer");
  }
  expect(phaseTools("review")).toContain("sample_export");
  expect(phaseTools("checked")).toContain("close_ticket");
  expect(phaseTools("checked")).not.toContain("notify_customer");
  expect(phaseTools("failed")).toContain("return_ticket");
  expect(phaseTools("closed")).toEqual(["notify_customer","send"]);
  const row={version:"v1",notice_run:"support"};
  const result={version:"v1",count:2000,complete:true,rows:2000,uniqueIDs:2000};
  expect(validCheck(row,"support",result,"v1")).toBe(true);
  expect(validCheck(row,"engineer",result,"v1")).toBe(false);
  expect(validCheck(row,"support",result,"v2")).toBe(false);
  for(const patch of [{version:"old"},{count:500},{rows:1999},{uniqueIDs:1999},{complete:false}])
    expect(validCheck(row,"support",{...result,...patch},"v1")).toBe(false);
});

test("a run switch does not reset case or hourly limits",()=>{
  const db=new Database(":memory:");
  initializeMeter(db);
  try{
    expect(()=>reserve(db,2,"a",limits.output,0)).toThrow("Case budget");
    for(let i=0;i<limits.case;i++)reserve(db,1,"e",0,0);
    expect(()=>reserve(db,1,"s",0,1)).toThrow("Case budget");
    for(let i=limits.case;i<limits.hour;i++)reserve(db,i,"t",0,0);
    expect(()=>reserve(db,2,"s",0,100)).toThrow("hourly budget");
    reserve(db,2,"s",0,3600001);
  }finally{db.close()}
});
