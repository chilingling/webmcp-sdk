import fs from 'node:fs'
import path from 'node:path'

const dir = 'C:\\poc\\results'
let out = ''
let failed = 0
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
  const { label, rows } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
  out += `\n### ${label}\n\n| 结果 | 项目 | 详情 |\n| --- | --- | --- |\n`
  for (const r of rows) {
    if (r.kind === 'check' && !r.ok) failed++
    const detail = r.detail === undefined ? '' : JSON.stringify(r.detail).slice(0, 700).replace(/\|/g, '\\|')
    out += `| ${r.kind === 'observe' ? '记录' : r.ok ? '通过' : '未通过'} | ${r.name.replace(/\|/g, '\\|')} | \`${detail.replace(/`/g, "'")}\` |\n`
  }
}
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out)
console.log(`未通过 ${failed} 项`)
process.exit(failed ? 1 : 0)
