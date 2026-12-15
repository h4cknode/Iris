import { expect, test } from 'bun:test';
import { predict } from '../src/runtime/channels/suggestions.ts';
import type { Event, Log, Model, NewEvent } from '../src/runtime/types.ts';

function fixture(label = 'dettaglio consumi') {
  const saved = new Map<string,NewEvent>();
  const open = () => ({ events:()=>[], event:(id:string)=>saved.get(id),
    append:(e:NewEvent)=>saved.set(e.id!,e) }) as unknown as Log;
  const log = open();
  let calls = 0;
  const model = { reply:async()=>{calls++;return {text:label,stop:'done',calls:[],usage:{},model:'test'};} } as unknown as Model;
  const run = (text:string, id='1', source=log) => predict(source,
    {id,agentId:'a',sessionId:'s',payload:{text}} as Event & {sessionId:string},model,new AbortController().signal);
  return {run,open,calls:()=>calls};
}

test('skip confirmation even with formatting and trailing sources',async()=>{
  const f=fixture();
  for(const text of ['**Procedo?**\n\n*Fonte: Iris*','Vuoi che aggiorni il registro?', 'Fatto. Confermi?', 'Procediamo con i test?']) await f.run(text);
  expect(f.calls()).toBe(0);
  expect(await f.run('Il consumo è al 13%.')).toBe('dettaglio consumi');
});
test('same answer: no extra call concurrently or on reopen; new answer still predicted',async()=>{
  const f=fixture();
  await Promise.all([f.run('Dati'),f.run('Dati')]);
  expect(await f.run('Dati','1',f.open())).toBe('dettaglio consumi');
  expect(f.calls()).toBe(1);
  await f.run('Dati','2'); expect(f.calls()).toBe(2);
});
test('remember empty predictions',async()=>{
  const f=fixture(''); await f.run('Dati'); expect(await f.run('Dati')).toBeUndefined(); expect(f.calls()).toBe(1);
});
