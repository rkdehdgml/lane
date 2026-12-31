import { invoke } from '@tauri-apps/api/core'
import type { VcsHost } from './host'

/** The commands of the program, named in host.ts. */
export const vcsHost: VcsHost = {
  tools: () => invoke('vcs_tools'), run: (root, line, file, files, message) => invoke('vcs_run', { root, line, file, files, message }),
  stop: root => invoke('vcs_stop', { root }), merged: root => invoke('git_merged', { root }), take: (root, path, theirs) => invoke('git_take', { root, path, theirs }),
  svn: {
    working: root => invoke('svn_working', { root }), status: root => invoke('svn_status', { root }), incoming: root => invoke('svn_incoming', { root }), diff: (root, path, kind) => invoke('svn_diff', { root, path, kind }),
    update: root => invoke('svn_update', { root }), switch: (root, url) => invoke('svn_switch', { root, url }), connect: (root, url) => invoke('svn_connect', { root, url }),
    commit: (root, paths, message) => invoke('svn_commit', { root, paths, message }), revert: (root, paths) => invoke('svn_revert', { root, paths }), lock: (root, paths, on) => invoke('svn_lock', { root, paths, on }),
    log: (root, from, max, path = '') => invoke('svn_log', { root, path, from, max }), incomingDiff: (root, path, kind) => invoke('svn_incoming_diff', { root, path, kind }), fileDiff: (root, revision, path, old, kind) => invoke('svn_file_diff', { root, revision, path, old, kind }),
    conflict: (root, path) => invoke('svn_conflict', { root, path }), resolve: (root, path, text) => invoke('svn_resolve', { root, path, text }), take: (root, path, theirs) => invoke('svn_take', { root, path, theirs }),
  },
  past: root => invoke('past_list', { root }), pastDiff: (path, at) => invoke('past_diff', { path, at }), pastRestore: (path, at) => invoke('past_restore', { path, at }),
}
