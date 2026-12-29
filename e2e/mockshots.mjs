// node e2e/mockshots.mjs <Lane.exe> <folder of *.dc.html> <folder for pictures>: draws the first state of every mockup in a window of Lane, to lay beside the real screens.
import fs from 'node:fs'
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const [exe, from, to] = process.argv.slice(2); fs.mkdirSync(to, { recursive: true })
const files = Object.fromEntries(fs.readdirSync(from).filter(f => f.endsWith('.dc.html')).map(f => { const s = fs.readFileSync(path.join(from, f), 'utf8'), tag = /<script type="text\/x-dc"[^>]*>/.exec(s); return [f.replace('.dc.html', ''), { body: /<x-dc>([\s\S]*)<\/x-dc>/.exec(s)[1], code: tag ? s.slice(tag.index + tag[0].length, s.indexOf('</script>', tag.index)) : '', size: (JSON.parse(/data-props='([^']*)'/.exec(tag?.[0] ?? '')?.[1] ?? '{}').$preview) ?? { width: 1440, height: 900 } }] }))
const a = await start(exe, ''); await sleep(1500); await a.cdp('Page.setBypassCSP', { enabled: true }); await a.cdp('Page.reload'); await sleep(2000)
await a.js(() => {
  let faces = ''; for (const s of document.styleSheets) for (const r of s.cssRules) if (r instanceof CSSFontFaceRule) faces += r.cssText.replace(/url\("(?!http|data)([^"]*)"\)/g, (_, u) => `url("${new URL(u, s.href ?? location.href)}")`).replace('Lane Sans', 'Noto Sans KR').replace(/local\([^)]*\),?\s*/, '')
  globalThis.faces_ = faces; document.head.replaceChildren(); document.body.replaceChildren()
})
const bad = []
for (const [name, f] of Object.entries(files)) {
  const { width, height } = f.size; await a.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  try { await a.js((files, name) => {
    class DCLogic { constructor(p) { this.props = p } setState() {} renderVals() { return {} } }
    const look = (v, e) => e.trim().split('.').reduce((o, k) => o?.[k], v)
    const make = (name, props) => {
      const f = files[name], C = f.code.trim() ? new Function('DCLogic', f.code + '\nreturn Component')(DCLogic) : DCLogic, c = new C(props); c.props = props
      const t = document.createElement('template'); t.innerHTML = f.body
      const walk = (parent, v) => { for (const n of [...parent.childNodes]) {
        if (n.nodeType === 3) { n.data = n.data.replace(/{{([^}]*)}}/g, (_, e) => look(v, e) ?? ''); continue }
        if (n.nodeType !== 1) continue
        const tag = n.tagName.toLowerCase(), at = k => { const m = /^{{([^}]*)}}$/.exec(n.getAttribute(k) ?? ''); return m ? look(v, m[1]) : n.getAttribute(k) }
        if (tag === 'sc-if') { if (at('value')) { walk(n, v); n.replaceWith(...n.childNodes) } else n.remove(); continue }
        if (tag === 'sc-for') { const all = at('list') ?? [], as = n.getAttribute('as'), out = []; all.forEach((x, i) => { const k = n.cloneNode(true); walk(k, { ...v, [as]: x, $index: i }); out.push(...k.childNodes) }); n.replaceWith(...out); continue }
        if (tag === 'dc-import') { n.replaceWith(...make(n.getAttribute('name'), Object.fromEntries([...n.attributes].map(a => [a.name, a.value])))); continue }
        if (tag === 'helmet') { for (const l of n.querySelectorAll('link')) l.remove(); n.replaceWith(...n.querySelectorAll('style')); continue }
        const checked = at('checked'), value = at('value')
        for (const x of [...n.attributes]) { if (/^on/i.test(x.name)) { n.removeAttribute(x.name); continue } if (x.value.includes('{{')) n.setAttribute(x.name, x.value.replace(/{{([^}]*)}}/g, (_, e) => look(v, e) ?? '')) }
        if (n.hasAttribute('checked') && !checked) n.removeAttribute('checked')
        walk(n, v); if (tag === 'select' && value != null) for (const o of n.options) o.toggleAttribute('selected', o.value === value || o.text === value)
      } }
      walk(t.content, { ...props, ...c.state, ...c.renderVals() }); return [...t.content.childNodes]
    }
    const s = document.createElement('style'); s.textContent = faces_; document.body.replaceChildren(s, ...make(name, {}))
    return document.fonts.ready.then(() => true)
  }, files, name) } catch (e) { bad.push(name + ': ' + e.message) }
  await sleep(150); await a.shot(path.join(to, name + '.png'))
}
console.log(Object.keys(files).length, 'mockups,', bad.length ? 'FAIL ' + bad.join('\n') : 'all drawn'); await a.end(); process.exit(bad.length ? 1 : 0)
