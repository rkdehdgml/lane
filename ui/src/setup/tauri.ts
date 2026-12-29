import { invoke } from '@tauri-apps/api/core'
import type { SetupHost } from './host'

/** The commands of the program, named in host.ts. */
export const setupHost: SetupHost = {
  look: paths => invoke('setup_look', { paths }), survey: dir => invoke('setup_survey', { dir }), facts: jdks => invoke('setup_facts', { jdks }), create: ask => invoke('setup_create', { ask }),
  tools: ask => invoke('setup_tools', { ask }), register: path => invoke('setup_register', { path }), backup: (kind, text) => invoke('setup_backup', { kind, text }), backups: kind => invoke('setup_backups', { kind }),
  times: paths => invoke('setup_times', { paths }), changed: (roots, since) => invoke('setup_changed', { roots, since }), encoding: root => invoke('setup_encoding', { root }), findText: (root, query, max, all) => invoke('setup_find_text', { root, query, max, all }), findFiles: (root, text, max, all) => invoke('setup_find_files', { root, text, max, all }),
  lombok: on => invoke('setup_lombok', { on }), measure: () => invoke('perf_measure'), sinceStart: () => invoke('perf_since_start'), restart: () => invoke('setup_restart'),
}
