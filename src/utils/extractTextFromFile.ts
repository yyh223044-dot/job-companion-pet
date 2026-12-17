import * as pdfjs from 'pdfjs-dist'
import mammoth from 'mammoth'

/** 简历单文件大小上限（与 PRD 5MB 对齐）。 */
export const RESUME_MAX_BYTES = 5 * 1024 * 1024

const TXT_EXT = new Set(['.txt', '.md', '.text'])
const PDF_EXT = new Set(['.pdf'])
const DOCX_EXT = new Set(['.docx'])

/** 取出文件名后缀（小写，含点）。 */
function fileExt(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

/** 校验简历文件非空且不超过大小上限。 */
function assertResumeFile(file: File): void {
  if (!file) throw new Error('未选择文件')
  if (file.size <= 0) throw new Error('文件为空')
  if (file.size > RESUME_MAX_BYTES) throw new Error('文件超过 5MB 上限')
}

/** 将 File 读为 ArrayBuffer。 */
async function readAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer()
}

/** 按纯文本读取 TXT/Markdown 等内容。 */
async function extractTxt(file: File): Promise<string> {
  const text = await file.text()
  return text.replace(/\u0000/g, '').trim()
}

/**
 * pdfjs worker：固定走 Vite 打包进 renderer 的本地文件。
 * 不依赖 CDN，避免打包后 CSP / 离线环境失败。
 */
function ensurePdfWorker(): void {
  if (pdfjs.GlobalWorkerOptions.workerSrc) return
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString()
}

/** 用 pdfjs 逐页抽取 PDF 文本。 */
async function extractPdf(file: File): Promise<string> {
  ensurePdfWorker()
  const data = new Uint8Array(await readAsArrayBuffer(file))
  const loadingTask = pdfjs.getDocument({ data })
  const pdf = await loadingTask.promise
  const parts: string[] = []

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
    const page = await pdf.getPage(pageNo)
    const content = await page.getTextContent()
    const line = content.items
      .map((item) => ('str' in item ? String(item.str) : ''))
      .filter(Boolean)
      .join(' ')
    if (line.trim()) parts.push(line.trim())
  }

  return parts.join('\n').trim()
}

/** 用 mammoth 抽取 DOCX 纯文本。 */
async function extractDocx(file: File): Promise<string> {
  const buffer = await readAsArrayBuffer(file)
  const result = await mammoth.extractRawText({ arrayBuffer: buffer })
  return (result.value ?? '').trim()
}

/**
 * 本地提取简历纯文本（渲染进程）。
 * 支持 TXT / PDF / DOCX。
 */
export async function extractTextFromFile(file: File): Promise<string> {
  assertResumeFile(file)
  const ext = fileExt(file.name)
  const mime = (file.type || '').toLowerCase()

  const isTxt =
    TXT_EXT.has(ext) || mime.startsWith('text/') || mime === 'application/json'
  const isPdf = PDF_EXT.has(ext) || mime === 'application/pdf'
  const isDocx =
    DOCX_EXT.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

  let text = ''
  if (isTxt) text = await extractTxt(file)
  else if (isPdf) text = await extractPdf(file)
  else if (isDocx) text = await extractDocx(file)
  else throw new Error('仅支持 PDF / TXT / DOCX')

  if (!text) throw new Error('未能从文件中提取到有效文本')
  return text
}
