import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)
const asar = require('D:/cursor_obj01/node_modules/.pnpm/node_modules/@electron/asar')

const src = 'C:/temp/ai-job-pet-release/win-unpacked/resources/app.asar'
const dest = 'C:/temp/ai-job-pet-asar-check'

fs.rmSync(dest, { recursive: true, force: true })
asar.extractAll(src, dest)

const main = fs.readFileSync(path.join(dest, 'out/main/index.js'), 'utf8')
const assetsDir = path.join(dest, 'out/renderer/assets')
const indexJs = fs.readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'))
const renderer = fs.readFileSync(path.join(assetsDir, indexJs), 'utf8')

const longSk = /sk-[a-zA-Z0-9]{20,}/
console.log('aiApiKey empty default in main:', /aiApiKey:\s*""/.test(main) || /aiApiKey:\s*''/.test(main))
console.log('long sk- in main?', longSk.test(main))
console.log('long sk- in renderer?', longSk.test(renderer))
console.log(
  'live2d model?',
  fs.existsSync(path.join(dest, 'out/renderer/live2d/shizuku/shizuku.model3.json'))
)
console.log(
  'pdf worker asset?',
  fs.readdirSync(assetsDir).some((f) => f.includes('pdf.worker'))
)
console.log(
  'unpacked icon?',
  fs.existsSync(
    'C:/temp/ai-job-pet-release/win-unpacked/resources/app.asar.unpacked/resources/icon.png'
  )
)
