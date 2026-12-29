import { Channel, invoke } from '@tauri-apps/api/core'
import type { AgentEvent, AgentsHost, BotNews } from './host'

/** The commands of the program, named in host.ts. */
export const agentsHost: AgentsHost = {
  listen: hear => invoke('agents_listen', { hear: new Channel<AgentEvent>(hear) }),
  prepare: ask => invoke('agents_prepare', { ask }), forget: session => invoke('agents_forget', { session }),
  changes: (session, path) => invoke('agents_changes', { session, path }), settle: (session, path, base) => invoke('agents_settle', { session, path, base }),
  tools: () => invoke('agents_tools'), account: (tool, id) => invoke('agents_account', { tool, id }), accountAdd: () => invoke('agents_account_add'),
  bot: async (ask, hear) => { const id = await invoke<number>('agents_bot', { ask, hear: new Channel<BotNews>(hear) }); return { answer: (ask, allow) => invoke('agents_bot_answer', { id, ask, allow }), stop: () => invoke('agents_bot_stop', { id }) } },
  load: name => invoke('agents_load', { name }), keep: (name, text) => invoke('agents_keep', { name, text }),
}
