import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Log, RunInput, Tools } from './types.ts';

// Enrolment is local to this home, one agent and a bounded period. No polling or model call.
export function enrolled(home: string, agentId: string, now = Date.now()): boolean {
  try {
    const config = JSON.parse(readFileSync(join(home, 'codex-monitor.json'), 'utf8'));
    return config.agentId === agentId && typeof config.until === 'string' && Date.parse(config.until) > now;
  } catch { return false; }
}

// Only retain the two public counters, never raw tool output or error details.
export function counters(output: string) {
  const read = (label: string) => {
    const line = output.split('\n').find(s => s.startsWith(`- Codex, ${label}: `));
    const match = line?.match(/: (\d{1,3})% used(?:, (?:resets|refused until) (today|[A-Za-z]{3},? \d{1,2} [A-Za-z]{3}) at (\d\d:\d\d) \(in [^)]*\))?$/);
    if (!match || Number(match[1]) > 100) return null;
    return { percent: Number(match[1]), reset: match[2] ? `${match[2]} ${match[3]}` : null };
  };
  const fiveHours = read('5 hours'), week = read('week');
  return fiveHours && week ? { fiveHours, week } : null;
}

export async function sampleQuota(home: string, input: RunInput, tools: Tools, log: Pick<Log, 'append' | 'event'>) {
  try {
    const agentId = input.agent.id;
    const messages = input.events.filter(e => e.type === 'message');
    if (!messages.length || !enrolled(home, agentId) || input.signal.aborted) return;
    const id = `codex:${messages[0]!.id}`;
    if (log.event(id)) return;
    const reader = tools.specs().find(tool => tool.name === 'chatgpt_usage');
    if (reader?.needs !== 'read' || !reader.looks) return;
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(5000)]);
    const result = await tools.execute({ id, name: 'chatgpt_usage', input: {} }, signal).catch(() => null);
    const counts = result && 'output' in result && !result.isError ? counters(result.output) : null;
    if (input.signal.aborted) return;
    log.append({ id, agentId, sessionId: input.run.sessionId, runId: input.run.id, kind: 'step',
      type: 'codex_quota', replyTo: messages[0]!.id,
      payload: { messages: messages.length, ...(counts ?? { unavailable: true }) } });
  } catch { /* A telemetry failure cannot interrupt the conversation. */ }
}
