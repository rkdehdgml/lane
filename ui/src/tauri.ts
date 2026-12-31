import { setupHost } from './setup/tauri'
import { tauriServers } from './servers/host'
import { vcsHost } from './vcs/tauri'
import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { agentsHost } from './agents/tauri'
import type { Link } from './rpc'
import type { Host } from './types'

const win = getCurrentWindow()

type Heard = { message: string } | { end: string }
async function link(command: string, args: object, hear: (m: string) => void, end: (why: string) => void): Promise<Link> {
  const { id, pid } = await invoke<{ id: number; pid: number }>(command, { ...args, hear: new Channel<Heard>(m => { if ('message' in m) hear(m.message); else end(m.end) }) })
  return { pid, send: text => invoke('wire_send', { id, text }), stop: () => invoke('wire_stop', { id }) }
}

export const host: Host = {
  list: (dir, all) => invoke('list', { dir, all }),
  read: path => invoke('read', { path }),
  bytes: async path => new Uint8Array(await invoke<ArrayBuffer>('read_bytes', { path })), openOutside: (path, choose) => invoke('open_outside', { path, choose }), showInFolder: path => invoke('show_in_folder', { path }),
  save: file => invoke('save', { file }),
  findFiles: (root, text, max) => invoke('find_files', { root, text, max }),
  findText: (root, query, max) => invoke('find_text', { root, query, max }),
  vcs: vcsHost, setup: setupHost, server: tauriServers(invoke), endpoints: root => invoke('endpoints', { root }), mappers: root => invoke('mappers', { root }),
  steps: (root, path, line) => invoke('steps', { root, path, line }),
  git: {
    past: path => invoke('git_past', { path }), status: root => invoke('git_status', { root }), diff: (root, path, old) => invoke('git_diff', { root, path, old }), log: (root, skip, max, path = '') => invoke('git_log', { root, path, skip, max }),
    files: (root, id) => invoke('git_files', { root, id }), fileDiff: (root, id, path, old) => invoke('git_file_diff', { root, id, path, old }),
    commit: (root, paths, message) => invoke('git_commit', { root, paths, message }), restore: (root, paths) => invoke('git_restore', { root, paths }),
    branches: root => invoke('git_branches', { root }), switch: (root, name) => invoke('git_switch', { root, name }), createBranch: (root, name) => invoke('git_create_branch', { root, name }), merge: (root, name) => invoke('git_merge', { root, name }),
    pull: root => invoke('git_pull', { root }), push: root => invoke('git_push', { root }), init: root => invoke('git_init', { root }), conflict: (root, path) => invoke('git_conflict', { root, path }),
    resolve: (root, path, text) => invoke('git_resolve', { root, path, text }), finishMerge: root => invoke('git_merge_finish', { root }), abortMerge: root => invoke('git_merge_abort', { root }),
  },
  agents: agentsHost,
  create: (dir, name, folder, text) => invoke('create', { dir, name, folder, text }), rename: (from, to) => invoke('rename', { from, to }), remove: path => invoke('remove', { path }),
  http: ask => invoke('http_send', { ask }),
  db: { drivers: (root, settings) => invoke('db_drivers', { root, settings }), start: (hear, end) => link('db_start', {}, hear, end) },
  lang: { find: kind => invoke('lang_find', { kind }), start: (kind, root, hear, end) => link('lang_start', { kind, root }, hear, end) },
  java: { info: (root, more) => invoke('java_info', { root, more }), start: (root, heap, hear, end, fresh = false) => link('java_start', { root, heap, fresh }, hear, end), connect: (port, hear, end) => link('wire_connect', { port }, hear, end) },
  term: {
    shell: () => invoke('term_shell'),
    start: async (command, dir, env, cols, rows, hear, end) => {
      const { id, pid } = await invoke<{ id: number; pid: number }>('term_start', { command, dir, env, cols, rows, hear: new Channel<ArrayBuffer | number>(m => { if (typeof m === 'number') end(m); else hear(new Uint8Array(m)) }) })
      return { id, pid, write: text => invoke('term_write', { id, text }), drawn: n => void invoke('term_drawn', { id, n }), resize: (cols, rows) => invoke('term_resize', { id, cols, rows }), stop: () => invoke('term_stop', { id }) }
    },
  },
  project: root => invoke('project', { root }), tomcat: (root, plan) => invoke('tomcat_prepare', { root, plan }), browse: url => invoke('browse', { url }),
  startFolder: () => invoke('start_folder'),
  pickFolder: async () => await open({ directory: true, title: '폴더 열기' }) ?? '',
  pickFile: async (title, ext) => await open({ title, filters: ext === '*' ? [] : [{ name: ext, extensions: [ext] }] }) ?? '',
  setTitle: title => win.setTitle(title),
  window: {
    drag: () => invoke('window_drag'), minimize: () => win.minimize(), toggle: () => win.toggleMaximize(), close: () => win.close(),
    onSize: async run => { const look = async () => run(await win.isMaximized()); await win.onResized(() => void look()); await look() },
  },
  onFocus: async run => { await win.onFocusChanged(e => { if (e.payload) run() }) },
  onClose: async mayClose => {
    let asking = false
    await win.onCloseRequested(async e => {
      // Decide first, close later: an error in here must never leave a window that cannot be closed by itself.
      e.preventDefault()
      if (asking) return
      asking = true
      try { if (await mayClose()) await win.destroy() } finally { asking = false }
    })
  },
}
