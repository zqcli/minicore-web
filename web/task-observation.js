import { sourceKey } from './host.js';
import { SessionObservation, faultText, interactionView, sessionTarget, statusView } from './host-state.js';

// Only the selected child has a preview subscription. Reading never loads or resumes it.
export class TaskObservation {
  constructor(client, identity, onChange, isCurrent = () => true) {
    this.client = client; this.identity = { ...identity }; this.onChange = onChange; this.isCurrent = isCurrent;
    this.closed = false; this.epoch = 0; this.work = new Map(); this.toolReads = new Map(); this.stream = null; this.loading = true; this.error = ''; this.errors = new Set();
    this.ready = this.refresh();
  }
  valid(epoch = this.epoch) { return !this.closed && epoch === this.epoch && this.isCurrent() && this.client.online; }
  publish() {
    if (!this.valid()) return;
    const obs = this.observation;
    const state = obs.state || (obs.info && {
      lifecycle: obs.info.lifecycle || 'open',
      residency: obs.info.residency,
      scheduling: obs.info.scheduling || 'auto',
      active_turn_id: obs.info.active_turn_id || null,
      pending_interactions: [],
    }) || null;
    const pending = state?.pending_interactions?.[0];
    const tool = pending && [...obs.tools.values()].find(t => t.tool_call_id === pending.tool_call_id && t.turn_id === state.active_turn_id);
    this.onChange({ blocks: obs.render().blocks, state, info: obs.info, status: statusView(state, obs.turns.get(state?.active_turn_id)),
      interaction: interactionView(pending, state, tool), hasEarlier: !!obs.nextCursor, historyReady: !!obs.historyReady, error: this.error, loading: this.loading });
  }
  fail(error, epoch) {
    if (!this.valid(epoch)) return;
    this.loading = false; this.errors.add(error?.message || faultText(error?.fault)); this.error = [...this.errors].join('\n'); this.publish();
  }
  async refresh() {
    if (this.closed) return;
    const epoch = ++this.epoch, client = this.client, target = sessionTarget(this.identity);
    this.stream?.close().catch(() => {}); this.stream = null; this.work.clear(); this.toolReads.clear(); this.loading = true; this.error = ''; this.errors.clear();
    const obs = this.observation = new SessionObservation(this.identity);
    try {
      const stream = await client.subscribe({ scope: { kind: 'session', ...target }, categories: ['state', 'output', 'completion', 'message', 'interaction'] }, {
        onBaseline: baseline => {
          if (!this.valid(epoch)) return;
          obs.baseline(baseline); this.publish(); this.repairOutputs(epoch);
          for (const tool of obs.tools.values()) this.readTool(tool, epoch);
        },
        onEvent: event => {
          if (!this.valid(epoch) || !obs.event(event)) return;
          this.publish();
          if (event.kind === 'toolcall.state' || event.kind === 'interaction.requested') this.readTool(event, epoch);
          if (/output.delta$/.test(event.kind)) this.repairOutputs(epoch, event);
        },
        onResync: fault => this.fail(new Error('Child observation ended: ' + faultText(fault)), epoch),
      });
      if (!this.valid(epoch)) { await stream.close(); return; }
      this.stream = stream;
      // Settle these independently: either useful result or fault is visible
      // without waiting for the unrelated request to finish.
      const initialRead = (method, params, install) => Promise.resolve().then(() => {
        if (this.valid(epoch)) return client.call(method, params);
      }).then(result => {
        if (!this.valid(epoch)) return;
        install(result); this.publish();
      }).catch(error => this.fail(error, epoch));
      await Promise.all([
        initialRead('session.get', { target }, info => {
          if (info.id !== target.session_id || info.agent_id !== target.agent_id) throw new Error('Child preview came from a different source');
          obs.info = info;
        }),
        initialRead('session.history.read', { target, request: { cursor: null, limit: 120, direction: 'backward' } }, history => {
          if (!obs.historyPage(history)) throw new Error('Child preview came from a different source');
        }),
      ]);
      if (!this.valid(epoch)) { await stream.close(); return; }
      this.loading = false; this.publish();
    } catch (error) { this.fail(error, epoch); }
  }
  async loadOlder() {
    const obs = this.observation, epoch = this.epoch, cursor = obs.nextCursor;
    if (!this.valid(epoch) || !cursor || this.work.has('history')) return false;
    let work;
    try {
      work = this.client.call('session.history.read', { target: sessionTarget(this.identity), request: { cursor, limit: 120, direction: 'backward' } });
      this.work.set('history', work);
      const page = await work;
      if (!this.valid(epoch)) return false;
      if (!obs.historyPage(page, true)) throw new Error('Child preview came from a different source');
      this.publish(); return this.valid(epoch);
    } catch (error) { this.fail(error, epoch); return false; }
    finally { if (this.work.get('history') === work) this.work.delete('history'); }
  }
  readTool(source, epoch) {
    const key = 'tool:' + sourceKey(source);
    if (!this.valid(epoch)) return;
    let read = this.toolReads.get(key);
    if (!read) { read = { source: { ...source }, revision: null, demand: 0, running: false }; this.toolReads.set(key, read); }
    const revision = source.data?.runner_revision ?? source.runner_revision;
    if (Number.isFinite(revision)) read.revision = Math.max(read.revision ?? revision, revision);
    read.demand++;
    if (!read.running) { read.running = true; this.readToolDemand(key, read, this.observation, epoch); }
  }
  async readToolDemand(key, read, obs, epoch) {
    try {
      while (this.valid(epoch) && this.toolReads.get(key) === read) {
        const demand = read.demand, source = read.source;
        try {
          const snapshot = await this.client.call('toolcall.get', { target: sessionTarget(source), tool: { turn_id: source.turn_id, tool_call_id: source.tool_call_id } });
          if (!this.valid(epoch) || this.toolReads.get(key) !== read) return;
          if (sourceKey(snapshot) !== sourceKey(source)) throw new Error('Tool snapshot came from a different source');
          const revision = snapshot.data?.runner_revision;
          const fresh = read.revision == null || Number.isFinite(revision) && revision >= read.revision;
          if (fresh && obs.toolSnapshot(snapshot)) this.publish();
          else if (read.demand === demand) {
            this.fail(new Error('Tool snapshot is older than the latest observed state'), epoch);
            if (read.demand === demand) return;
          }
          // A request started before a newer event cannot satisfy an unversioned
          // interaction. Coalesce that event into one subsequent read.
          if (read.demand !== demand) continue;
          this.toolReads.delete(key); return;
        } catch (error) {
          if (!this.valid(epoch) || this.toolReads.get(key) !== read) return;
          this.fail(error, epoch);
          if (read.demand === demand) return;
        }
      }
    } finally { if (this.toolReads.get(key) === read) read.running = false; }
  }
  repairOutputs(epoch, source) {
    const obs = this.observation;
    const buffers = source ? obs.outputSources.get(sourceKey(source))?.values() || [] : obs.outputs.values();
    for (const buffer of buffers) {
      const key = 'output:' + buffer.key + ':' + buffer.channel;
      if (!this.valid(epoch) || !buffer.nextRead() || this.work.has(key)) continue;
      const work = this.readOutput(buffer, obs, epoch);
      this.work.set(key, work);
      work.finally(() => { if (this.work.get(key) === work) this.work.delete(key); });
    }
  }
  async readOutput(buffer, obs, epoch) {
    let request;
    while (this.valid(epoch) && (request = buffer.nextRead())) {
      const source = buffer.source;
      try {
        const result = await this.client.call(source.tool_call_id ? 'toolcall.output.read' : 'turn.output.read', {
          target: sessionTarget(source), ...(source.tool_call_id ? { tool: { turn_id: source.turn_id, tool_call_id: source.tool_call_id } } : { turn_id: source.turn_id, response_index: source.response_index }), request,
        });
        if (!this.valid(epoch)) return;
        buffer.add(result, result.data);
        if (buffer.position <= request.start) throw new Error('Host output read did not advance');
        obs.dirtyKeys.add(source.tool_call_id ? 'tool:' + source.turn_id + ':' + source.tool_call_id : 'model:' + source.turn_id + ':' + source.response_index);
        this.publish();
      } catch (error) {
        if (!this.valid(epoch)) return;
        buffer.fault = error.fault || { message: error.message };
        obs.dirtyKeys.add(source.tool_call_id ? 'tool:' + source.turn_id + ':' + source.tool_call_id : 'model:' + source.turn_id + ':' + source.response_index);
        this.fail(error, epoch); return;
      }
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true; this.epoch++; this.work.clear(); this.toolReads.clear(); this.stream?.close().catch(() => {}); this.stream = null;
  }
}
