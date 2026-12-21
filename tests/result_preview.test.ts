import {due} from '../src/runtime/loop/length.ts';
import {expect, test} from 'bun:test';
import {createContext} from '../src/runtime/context/index.ts';
import {preview, resultReader} from '../src/runtime/tools/result-preview.ts';
import {isAssigned} from '../src/runtime/tools/choices.ts';
import type {Agent, Event, ToolResult} from '../src/runtime/types.ts';
const result: ToolResult = {callId:'one', output:'START'+'🌳'.repeat(3500)+'END', isError:true};
const event = {kind:'step',type:'tool_result',seq:42,payload:result} as Event;
const reader = resultReader(()=>[event]);
const read = (ref:number, offset=0)=>reader.run({ref,offset},'',new AbortController().signal);

test('bounded Unicode preview keeps head, tail, reference and error status',()=>{
  const out=preview(result,42);
  expect(Array.from(out.output)).toHaveLength(2000);
  expect(out.output).toMatch(/^START.*\n.*ref 42.*\n.*END$/);
  expect(out.isError).toBe(true);
  const short={...result,output:'🌳'.repeat(2000)};
  expect(preview(short,42)).toBe(short);
});
test('recover original without replay; reject missing, invalid and pre-summary references',async()=>{
  expect(await read(42)).toBe('Original tool error:\n'+result.output);
  expect(await read(42,3505)).toEndWith('END');
  await expect(read(1)).rejects.toThrow();
  await expect(read(42,-1)).rejects.toThrow();
  const after=resultReader(()=>[event,{kind:'step',type:'summary'} as Event]);
  await expect(after.run({ref:42},'',new AbortController().signal)).rejects.toThrow();
  expect(isAssigned(['read'],reader)).toBe(true);
  expect(isAssigned(['shell'],reader)).toBe(false);
});
test('actual context preserves original when reader unavailable or result already expanded',()=>{
  function build(name:string, enabled:boolean){
    const model={kind:'step',type:'model',payload:{text:'',calls:[{id:'one',name,input:{}}]}} as Event;
    const {turns}=createContext().build({agent:{name:'Test',mission:'test',profile:'ask'} as Agent,events:[model,event],tools:enabled?[reader]:[]});
    const turn=turns.at(-1);
    if(turn?.role!=='tool')throw Error('missing output');
    return turn.results[0]!.output;
  }
  expect(build('shell',true)).toContain('read_result');
  expect(build('shell',false)).toBe(result.output);
  expect(build('read_result',true)).toBe(result.output);
  expect(Array.from(result.output)).toHaveLength(3508);
});

test('summary checks fetch history only at the threshold and still respect the last summary', () => {
  let reads = 0;
  const history = () => {
    reads++;
    return [
      {kind:'step',type:'summary'} as Event,
      {kind:'step',type:'model',payload:{usage:{input:2000,cacheRead:10000,cacheWrite:5000}}} as Event,
    ];
  };
  expect(due(19999,20000,history)).toBe(false);
  expect(reads).toBe(0);
  expect(due(20000,20000,history)).toBe(false);
  expect(reads).toBe(1);
  expect(due(22000,20000,history)).toBe(true);
  expect(due(20000,20000,()=>[])).toBe(true);
});

test('plain and mixed text have the same code-point boundaries, including an odd split', () => {
  for (const piece of ['abcd', 'éléò', '檔案測試', 'a🧪ç漢']) {
    const input = {...result,output:piece.repeat(850)};
    const chars = Array.from(input.output);
    const note = '\n[Preview of 3400 characters; for omitted content use read_result with ref 23.]\n';
    const limit = note.length + 1003;
    expect(preview(input,23,limit).output).toBe(chars.slice(0,502).join('') + note + chars.slice(-501).join(''));
  }
});
