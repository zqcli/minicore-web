// A task is a view of native delegation facts, never a second execution owner.
const sameSession = (a, b) => !!a && !!b && a.agent_id === b.agent_id && a.session_id === b.session_id;
const associationKey = a => JSON.stringify([a.parent.agent_id, a.parent.session_id, a.origin.turn_id, a.origin.tool_call_id, a.child.agent_id, a.child.session_id, a.task_message_id]);
const valid = a => a?.parent?.agent_id && a.parent.session_id && a.origin?.turn_id && a.origin.tool_call_id && a.child?.agent_id && a.child.session_id && a.task_message_id;
export const taskKey = (a, host) => JSON.stringify([host.host_id, host.host_incarnation, associationKey(a)]);

export function mergeDelegations(...groups) {
  const merged = new Map();
  for (const a of groups.flat()) {
    if (!valid(a)) continue;
    const key = associationKey(a), old = merged.get(key);
    if (!old) { merged.set(key, structuredClone(a)); continue; }
    old.accepted_message_ids = [...new Set([...old.accepted_message_ids || [], ...a.accepted_message_ids || []])];
    for (const range of a.inputs || []) {
      const known = old.inputs?.find(r => r.turn.session_id === range.turn.session_id && r.turn.turn_id === range.turn.turn_id);
      if (!known) (old.inputs ||= []).push(structuredClone(range));
      else {
        known.message_ids = [...new Set([...known.message_ids || [], ...range.message_ids || []])];
        known.delegated_message_ids = [...new Set([...known.delegated_message_ids || [], ...range.delegated_message_ids || []])];
      }
    }
    old.completion ||= structuredClone(a.completion || null);
  }
  return [...merged.values()];
}

function taskStatus(a, child, isCurrent) {
  const completion = a.completion;
  if (completion) {
    const turns = completion.turns || [], failed = turns.find(t => t.outcome === 'failed');
    if (failed) return ['failed', 'Failed', failed.fault?.message || ''];
    if (turns.some(t => t.outcome === 'cancelled') || completion.discarded_inputs?.length) return ['cancelled', 'Cancelled', ''];
    if (turns.length) return ['completed', 'Completed', ''];
    return ['unavailable', 'Settled without a result', ''];
  }
  if (!child) return ['unavailable', 'Child Session unavailable', ''];
  if (!isCurrent) return ['unavailable', 'Task status unavailable', ''];
  const state = child.state || child;
  if (state.pending_interactions?.length || state.block_reason) return ['needs_input', state.block_reason?.message || 'Needs input', state.block_reason?.message || ''];
  if (state.active_turn_id || state.preparing || state.compaction && state.compaction.state?.phase !== 'finished') return ['running', 'Running', ''];
  if (state.lifecycle === 'closed') return ['unavailable', 'Child Session closed', ''];
  return ['pending', state.scheduling === 'paused' ? 'Paused' : 'Pending handoff', ''];
}

export function taskRows(state, blocks, parentTarget = state?.session && { ...state.host, agent_id: state.session.agent_id, session_id: state.session.id }) {
  if (!state?.host || !parentTarget || parentTarget.host_id !== state.host.host_id || parentTarget.host_incarnation !== state.host.host_incarnation) return [];
  const owned = b => b.host_id === state.host.host_id && b.host_incarnation === state.host.host_incarnation && sameSession(b, parentTarget);
  const parentBlocks = blocks.filter(owned);
  const associations = mergeDelegations(...parentBlocks.map(b => b.delegations || []), ...state.sessions.map(s => s.state?.delegation ? [s.state.delegation] : []));
  const ranks = { needs_input: 0, running: 1, failed: 2, pending: 3, unavailable: 4, cancelled: 5, completed: 6 };
  return associations.filter(a => sameSession(a.parent, parentTarget)).map((association, index) => {
    const child = state.sessions.find(s => s.agent_id === association.child.agent_id && s.id === association.child.session_id);
    const current = child?.state?.delegation;
    const isCurrent = !!current && associationKey(current) === associationKey(association);
    const [status, label, fault] = taskStatus(association, child, isCurrent);
    const dispatch = parentBlocks.find(b => b.type === 'tool' && b.turn_id === association.origin.turn_id && b.tool_call_id === association.origin.tool_call_id);
    const title = dispatch?.arguments?.text || 'Task ' + association.task_message_id.slice(0, 8);
    return { key: taskKey(association, state.host), association, target: { host_id: state.host.host_id, host_incarnation: state.host.host_incarnation, ...association.child },
      title, agentName: state.agents.find(a => a.id === association.child.agent_id)?.name || association.child.agent_id,
      status, label, fault, isCurrent, childPresent: !!child, index };
  }).sort((a, b) => ranks[a.status] - ranks[b.status] || b.index - a.index);
}

export function taskSummary(rows) {
  const count = status => rows.filter(row => row.status === status).length;
  return [['needs_input', 'need input'], ['running', 'running'], ['failed', 'failed'], ['pending', 'pending'], ['completed', 'completed'], ['cancelled', 'cancelled'], ['unavailable', 'unavailable']]
    .map(([status, label]) => count(status) ? count(status) + ' ' + label : '').filter(Boolean).join(' · ');
}
