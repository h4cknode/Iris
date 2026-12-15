import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe as format } from '../models/chatgpt/usage.ts';
import { counters, enrolled, sampleQuota } from '../src/runtime/codex-monitor.ts';
import { predict } from '../src/runtime/channels/suggestions.ts';
import type { Event, Log, Model, NewEvent, RunInput, Tools } from '../src/runtime/types.ts';

const output = format(JSON.stringify({rate_limit: {
  primary_window: {used_percent: 22, limit_window_seconds: 18000, reset_after_seconds: 600},
  secondary_window: {used_percent: 12, limit_window_seconds: 604800, reset_after_seconds: 604800},
}}));

test('reads the two actual Codex windows, not unrelated output', () => {
  expect(counters(output)?.fiveHours.percent).toBe(22);
  expect(counters(output)?.week.percent).toBe(12);
  expect(counters(output)?.week.reset).toBeTruthy();
  expect(counters('bad data')).toBeNull();
});

test('one sample per user turn; no timer, other agent, expired grant or raw failure details', async () => {
  const home = mkdtempSync(join(tmpdir(), 'iris-test-'));
  try {
    expect(enrolled(home, 'a')).toBe(false);
    const until = new Date(Date.now()+60000).toISOString();
    writeFileSync(join(home,'codex-monitor.json'), JSON.stringify({agentId:'a', until}));
    expect(enrolled(home, 'b')).toBe(false);
    expect(enrolled(home, 'a', Date.parse(until))).toBe(false);
    const saved: NewEvent[] = [];
    const log = {event: (id:string) => saved.find(e=>e.id===id), append:(e:NewEvent)=>saved.push(e)} as unknown as Log;
    let calls = 0;
    const tools = {specs:()=>[{name:"chatgpt_usage",needs:"read",looks:true,description:"",input:{type:"object",properties:{},required:[],additionalProperties:false}}],execute:async call=>({callId:call.id,isError:++calls>1,output})} satisfies Tools;
    const sample = (id:string,type='message')=>sampleQuota(home,{agent:{id:'a'},run:{id:'r',sessionId:'s'},
      signal:new AbortController().signal,events:[{type,id}]} as unknown as RunInput, tools,log);
    await sample('t','timer'); await sample('1'); await sample('1'); await sample('2');
    expect(calls).toBe(2);
    expect(saved[0]?.payload).toEqual({messages:1,...counters(output)});
    expect(saved[1]?.payload).toEqual({messages:1,unavailable:true});
  } finally { rmSync(home,{recursive:true,force:true}); }
});

test('count accepted and discarded predictions without logging raw predictions',async()=>{
  const saved: NewEvent[]=[];
  const log={events:()=>[],event:()=>null,append:(e:NewEvent)=>saved.push(e)} as unknown as Log;
  const usage={input:6,output:2,cacheRead:1,cacheWrite:0};
  for(const text of ['','usage detail']) {
    const model={reply:async()=>({text,stop:'done',calls:[],model:'test',usage})} as unknown as Model;
    const answer={id:'answer',agentId:'a',sessionId:'s'} as Event & {sessionId:string};
    expect(await predict(log,answer,model,new AbortController().signal)).toBe(text||undefined);
  }
  expect(saved.map(e=>e.payload)).toEqual([{model:'test',usage},{model:'test',usage,label:'usage detail'}]);
});
