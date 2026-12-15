import fs from 'node:fs'
import path from 'node:path'

function isHighMatch(r) {
  return r.matchScore >= 75 && r.verdict === 'worth'
}

const cases = [
  [{ matchScore: 80, verdict: 'worth' }, true],
  [{ matchScore: 80, verdict: 'maybe' }, false],
  [{ matchScore: 70, verdict: 'worth' }, false],
  [{ matchScore: 75, verdict: 'worth' }, true],
  [{ matchScore: 74, verdict: 'worth' }, false],
  [{ matchScore: 90, verdict: 'skip' }, false]
]

let matchOk = true
for (const [input, expect] of cases) {
  const got = isHighMatch(input)
  if (got !== expect) {
    console.error('FAIL', input, 'got', got, 'expect', expect)
    matchOk = false
  }
}
console.log(matchOk ? 'isHighMatch: PASS' : 'isHighMatch: FAIL')

const dataPath = path.join(
  process.env.APPDATA || '',
  'job-companion-pet',
  'data',
  'app-data.json'
)
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
const apps = Array.isArray(raw.applications) ? raw.applications : []
console.log('persistence: applications.length =', apps.length)
const required = ['id', 'company', 'jobTitle', 'appliedAt', 'matchScore', 'jdSummary']
let fieldsOk = true
for (const row of apps) {
  for (const key of required) {
    if (!(key in row)) {
      fieldsOk = false
      console.error('missing field', key, row.id)
    }
  }
}
console.log(fieldsOk ? 'applications fields: PASS' : 'applications fields: FAIL')

const modal = fs.readFileSync('src/components/JdMatchModal.vue', 'utf8')
const stateChecks = [
  ["thinking", "petStore.setState('thinking')"],
  ["happy/idle", "isHighMatch(matched) ? 'happy' : 'idle'"],
  ["viewing_jd", "petStore.setState('viewing_jd')"]
]
let stateOk = true
for (const [name, needle] of stateChecks) {
  const pass = modal.includes(needle)
  console.log(pass ? `state OK: ${name}` : `state FAIL: ${name}`)
  if (!pass) stateOk = false
}

const src = fs.readFileSync('src/domain/jd/matchJD.ts', 'utf8')
const andOk = src.includes("matchScore >= 75 && result.verdict === 'worth'")
console.log(andOk ? 'isHighMatch AND in source: PASS' : 'isHighMatch AND in source: FAIL')

const deleteOk =
  fs.readFileSync('electron/store.ts', 'utf8').includes('export function deleteApplication') &&
  fs.readFileSync('electron/channels.ts', 'utf8').includes('DELETE_APPLICATION')
console.log(deleteOk ? 'deleteApplication wiring: PASS' : 'deleteApplication wiring: FAIL')

process.exit(matchOk && fieldsOk && stateOk && andOk && deleteOk ? 0 : 1)
