import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "./iris.ts";
import { scripted } from "./models/index.ts";
import type { Scripted } from "./models/index.ts";
import type { Iris } from "./iris.ts";
import type { ToolResult } from "./types.ts";

async function run(iris: Iris, count: number) {
  const stop = new AbortController();
  const keeper = iris.up({signal: stop.signal, everyMs: 10});
  try {
    const agent = iris.agent("support")!;
    for (let i = 0; i < 200; i++) {
      const runs = iris.runs(agent.id);
      if (runs.length >= count && runs.every(r => r.endedAt)) {
        expect(runs.every(r => !r.error)).toBe(true);
        return;
      }
      await Bun.sleep(15);
    }
    throw Error("Timed out waiting for scoped runs");
  } finally {
    stop.abort();
    await keeper;
  }
}

test("one agent, separate customer and ticket histories, memory and tool authority across restart", async () => {
  const home = mkdtempSync(join(tmpdir(), "iris-isolation-"));
  const dir = join(home,"extensions","desk");
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"extension.json"),JSON.stringify({script:"tool.js",tools:[
    {name:"receipt",about:"Request binding",needs:"read",sessionScoped:true},
    {name:"unbound",about:"Unsafe",needs:"read"},
  ]}));
  writeFileSync(join(dir,"tool.js"),'const s=JSON.parse(process.env.IRIS_TOOL_SCOPE);console.log(s.requestId)');
  const marker = "SYNTHETIC-CUSTOMER-A-PRIVATE";
  const script: Scripted[] = [];
  const model = scripted(script);
  let iris = openIris({ home, model });
  try {
    const agent = iris.createAgent({name:"support",mission:"Help",profile:"build",workspace:home,
      isolation:"session",toolAssignments:["send","memory","extension/desk/receipt"]});
    const notify = (customerId:string,ticketId:string,requestId:string,text="support") =>
      iris.notifyScoped(agent,{from:"mail",text,scope:{customerId,ticketId,requestId}});
    expect(()=>iris.notify(agent,{from:"mail",text:"unscoped"})).toThrow();
    expect(()=>notify("","1","1")).toThrow();
    for(const id of ["shell","list_sessions","read","personal","message_agent","extension/desk/unbound"]) {
      expect(()=>iris.replaceToolAssignments(agent.id,[id])).toThrow();
    }
    expect(()=>iris.createAgent({name:"ordinary",mission:"Help",workspace:home,
      toolAssignments:["extension/desk/receipt"]})).toThrow();
    const a = notify("a","1","r1",marker);
    expect(notify("a","1","r1").id).toBe(a.id);
    const b = notify("b","1","r2");
    const other = notify("a","2","r3");
    expect(new Set([a.sessionId,b.sessionId,other.sessionId]).size).toBe(3);
    script.push({calls:[
      {id:"save",name:"remember",input:{about:"notes",text:marker}},
      {id:"out",name:"send",input:{text:marker,final:true}},
    ]},{text:"done"},{calls:[
      {id:"old",name:"recall",input:{conversation:a.sessionId}},
      {id:"badName",name:"recall",input:{topic:"invalid/name"}},
      {id:"otherTopic",name:"recall",input:{topic:"notes-more"}},
      {id:"words",name:"recall",input:{words:"SYNTHETIC"}},
      {id:"shell",name:"shell",input:{command:"true"}},
      {id:"spoof",name:"receipt",input:{requestId:"r1"}},
      {id:"bound",name:"receipt",input:{}},
    ]},{text:"done"},{text:"done"});
    await run(iris,3);
    const results = iris.events({agentId:agent.id,sessionId:b.sessionId!,type:"tool_result"}).map(e=>e.payload as ToolResult);
    expect(results.filter(r=>r.isError).map(r=>r.callId)).toEqual(["old","badName","otherTopic","shell","spoof"]);
    expect(results.find(r=>r.callId==="bound")?.output.trim()).toBe("r2");
    expect(JSON.stringify(results)).not.toContain(marker);
    expect(model.requests.length).toBe(5);
    expect(JSON.stringify(model.requests.slice(2))).not.toContain(marker);
    expect(iris.events({agentId:agent.id,kind:"out",sessionId:a.sessionId!})).toHaveLength(1);
    iris.close();
    iris = openIris({home,model});
    expect(iris.agent(agent.id)?.isolation).toBe("session");
    expect(notify("a","1","r4").sessionId).toBe(a.sessionId);
    expect(notify("a","1","r5").sessionId).toBe(a.sessionId);
    script.push({calls:[{id:"bound4",name:"receipt",input:{}},
      {id:"saved",name:"recall",input:{topic:"notes-more"}}]},{text:"done"},
      {calls:[{id:"bound5",name:"receipt",input:{}}]},{text:"done"});
    await run(iris,5);
    expect(JSON.stringify(model.requests[5])).toContain(marker);
    const saved = iris.events({agentId:agent.id,sessionId:a.sessionId!,type:"tool_result"})
      .map(e=>e.payload as ToolResult).find(r=>r.callId==="saved");
    expect(saved?.output).toContain(marker);
    const receipts=iris.events({agentId:agent.id,type:"tool_result"}).map(e=>e.payload as ToolResult)
      .filter(r=>r.callId.startsWith("bound")).map(r=>r.output.trim());
    expect(receipts).toEqual(["r2","r4","r5"]);
  } finally {
    iris.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("a scoped policy narrows the live catalog and rechecks each call inside a model turn", async () => {
  const home=mkdtempSync(join(tmpdir(),"iris-phase-"));
  const model=scripted([{calls:[
    {id:"first",name:"send",input:{text:"First",final:false}},
    {id:"late",name:"send",input:{text:"Second",final:false}},
  ]},{text:"done"}]);
  let checks=0, requests=0;
  const iris=openIris({home,model,scopedPolicy:scope=>{
    expect(scope.requestId).toBe("r1");
    return {
      toolNames:()=>++checks<=2?["send","shell"]:["shell"],
      beforeModel:()=>{requests++},
    };
  }});
  try{
    const a=iris.createAgent({name:"support",mission:"Help",profile:"build",workspace:home,
      isolation:"session",toolAssignments:["send"]});
    iris.notifyScoped(a,{from:"mail",text:"hello",scope:{customerId:"a",ticketId:"t",requestId:"r1"}});
    await run(iris,1);
    expect(requests).toBe(2);
    expect(model.requests[0]?.tools.map(t=>t.name)).toEqual(["send"]);
    expect(model.requests[1]?.tools).toHaveLength(0);
    const results=iris.events({agentId:a.id,type:"tool_result"}).map(e=>e.payload as ToolResult);
    expect(results.map(r=>[r.callId,r.isError])).toEqual([["first",false],["late",true]]);
  }finally{iris.close();rmSync(home,{recursive:true,force:true})}
});
