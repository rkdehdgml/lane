// What this folder needs from the program around the page: one line for each function of ../../../core/src/tomcat.rs, with the same names and shapes.
import type { TomcatReady } from '../types'

/** A web project: `dir` is the project, `webapp` its folder with WEB-INF, `java` whether it has to be compiled. */
export interface WebModule { name: string; dir: string; webapp: string; java: boolean }
export interface TomcatHome { home: string; /** 0 when unknown */ major: number; /** "10.1" */ line: string; /** "10.1.63" */ version: string; /** how a person calls it; "" for the usual name */ name?: string; /** folder of the JDK that runs it; "" for the one of the project */ jre?: string }
export type Location = 'metadata' | 'install' | 'custom'
export interface Placed { path: string; webapp: string; classes: string[]; jars: string[]; reload: boolean; /** served where it stands, never copied */ external: boolean }
export interface ServerPlan { id: string; home: string; host: string; jdk: string; config: string; location: Location; custom: string; deploy: string; direct: boolean; separate: boolean; security: boolean; debug: boolean; modules: Placed[] }
export interface Port { name: string; /** 0 is the port that ends the server */ at: number; /** -1 is off */ port: number }
export interface ServerConfig { dir: string; base: string; files: string[]; ports: Port[]; mime: number }
export interface Published { ready: TomcatReady; copied: number; restart: boolean; /** copies put aside because they hold files that are nowhere else */ kept?: string[] }

export interface ServersHost {
  /** modules(root) */
  modules(root: string): Promise<WebModule[]>
  /** module(dir) */
  module(dir: string): Promise<WebModule>
  /** look(home) */
  look(home: string): Promise<TomcatHome>
  /** config(root, plan, port): makes the settings with this HTTP port when there are none yet */
  config(root: string, plan: ServerPlan, port: number): Promise<ServerConfig>
  /** duplicate(root, from, to, http) */
  duplicate(root: string, from: ServerPlan, to: ServerPlan, http: number): Promise<ServerConfig>
  /** port(root, plan, at, port) */
  port(root: string, plan: ServerPlan, at: number, port: number): Promise<ServerConfig>
  /** publish(root, plan, running, clean) */
  publish(root: string, plan: ServerPlan, running: boolean, clean: boolean): Promise<Published>
  /** clean_work(root, plan) */
  cleanWork(root: string, plan: ServerPlan): Promise<void>
  /** forget(root, plan) */
  forget(root: string, plan: ServerPlan): Promise<void>
  /** listener(port): the process that listens there, or 0 */
  listener(port: number): Promise<number>
}
type Invoke = <T>(command: string, args: Record<string, unknown>) => Promise<T>
/** The commands as app/src/main.rs has to offer them. */
export const tauriServers = (invoke: Invoke): ServersHost => ({
  modules: root => invoke('web_modules', { root }), module: dir => invoke('web_module', { dir }), look: home => invoke('tomcat_look', { home }),
  config: (root, plan, port) => invoke('server_config', { root, plan, port }), duplicate: (root, from, to, http) => invoke('server_duplicate', { root, from, to, http }), port: (root, plan, at, port) => invoke('server_port', { root, plan, at, port }),
  publish: (root, plan, running, clean) => invoke('server_publish', { root, plan, running, clean }), cleanWork: (root, plan) => invoke('server_clean_work', { root, plan }), forget: (root, plan) => invoke('server_forget', { root, plan }), listener: port => invoke('port_listener', { port }),
})
