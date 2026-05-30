'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const os = require('os')
const { app } = require('electron')
const { execFileSync, execFile } = require('child_process')

function getThumbsDir() {
  const dir = path.join(app.getPath('userData'), 'thumbs')
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function getThumbPath(filePath) {
  const hash = crypto.createHash('sha256').update(filePath).digest('hex')
  return path.join(getThumbsDir(), `${hash}.png`)
}

function getThumbPathSvg(filePath) {
  const hash = crypto.createHash('sha256').update(filePath).digest('hex')
  return path.join(getThumbsDir(), `${hash}.svg`)
}

// Extract thumbnail from 3MF ZIP
function extract3MFThumb(filePath, thumbPath) {
  try {
    const AdmZip = require('adm-zip')
    const zip = new AdmZip(filePath)
    const entries = zip.getEntries()

    for (const entry of entries) {
      const n = entry.entryName.toLowerCase()
      if (n.includes('thumbnail') && (n.endsWith('.png') || n.endsWith('.jpg') || n.endsWith('.jpeg'))) {
        const data = entry.getData()
        if (data && data.length > 0) {
          fs.writeFileSync(thumbPath, data)
          return true
        }
      }
    }
    return false
  } catch (_) {
    return false
  }
}

// Generate a placeholder SVG thumbnail
function generatePlaceholderSvg(filePath, ext) {
  const svgPath = getThumbPathSvg(filePath)
  const color = ext === '3mf' ? '#7c6ef7' : '#14b8a6'
  const label = ext.toUpperCase()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">
  <rect width="320" height="240" fill="#1a1d2b" rx="8"/>
  <rect x="110" y="70" width="100" height="100" fill="${color}" opacity="0.15" rx="8"/>
  <path d="M160 85 L185 115 L160 145 L135 115 Z" fill="${color}" opacity="0.6"/>
  <path d="M160 85 L185 115 L160 115 Z" fill="${color}" opacity="0.3"/>
  <path d="M160 115 L185 115 L160 145 Z" fill="${color}" opacity="0.4"/>
  <text x="160" y="175" text-anchor="middle" fill="${color}" font-family="system-ui,sans-serif" font-size="14" font-weight="600">${label}</text>
</svg>`
  fs.writeFileSync(svgPath, svg)
  return svgPath
}

// Ruta del preview 3D (qlmanage) — distinta del thumb normal
function get3dPreviewPath(filePath) {
  const hash = crypto.createHash('sha256').update(filePath).digest('hex')
  return path.join(getThumbsDir(), `${hash}_3d.png`)
}

// Genera preview 3D con qlmanage (macOS). Devuelve la ruta o null.
function tryQlmanage(filePath, outPath) {
  if (process.platform !== 'darwin') return false
  try {
    const tmpDir = os.tmpdir()
    const basename = path.basename(filePath)
    execFileSync('qlmanage', ['-t', '-s', '512', '-o', tmpDir, filePath], { timeout: 5000, stdio: 'ignore' })
    const qlOut = path.join(tmpDir, `${basename}.png`)
    if (fs.existsSync(qlOut) && fs.statSync(qlOut).size > 1000) {
      fs.copyFileSync(qlOut, outPath)
      try { fs.unlinkSync(qlOut) } catch (_) {}
      return true
    }
  } catch (_) {}
  return false
}

// Async: genera preview 3D sin bloquear el hilo principal
function generate3dPreviewAsync(filePath) {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') return resolve(null)

    const outPath = get3dPreviewPath(filePath)

    // Usar cache si es válido
    if (fs.existsSync(outPath)) {
      try {
        const ps = fs.statSync(outPath)
        const fs2 = fs.statSync(filePath)
        if (ps.size > 1000 && ps.mtimeMs >= fs2.mtimeMs) return resolve(outPath)
      } catch (_) {}
    }

    const tmpDir = os.tmpdir()
    const basename = path.basename(filePath)
    const qlOut = path.join(tmpDir, `${basename}.png`)

    const proc = execFile('qlmanage', ['-t', '-s', '512', '-o', tmpDir, filePath], { stdio: 'ignore' })
    const timer = setTimeout(() => { try { proc.kill() } catch (_) {}; resolve(null) }, 7000)

    proc.on('close', () => {
      clearTimeout(timer)
      try {
        if (fs.existsSync(qlOut) && fs.statSync(qlOut).size > 1000) {
          fs.copyFileSync(qlOut, outPath)
          try { fs.unlinkSync(qlOut) } catch (_) {}
          return resolve(outPath)
        }
      } catch (_) {}
      resolve(null)
    })
  })
}

async function generateThumbnail(filePath) {
  const ext = path.extname(filePath).toLowerCase().slice(1)
  const thumbPath = getThumbPath(filePath)

  // Check if cached thumbnail is valid
  if (fs.existsSync(thumbPath)) {
    const thumbStat = fs.statSync(thumbPath)
    const fileStat = fs.statSync(filePath)
    if (thumbStat.mtimeMs >= fileStat.mtimeMs) {
      return thumbPath
    }
  }

  if (ext === '3mf') {
    const ok = extract3MFThumb(filePath, thumbPath)
    if (ok) return thumbPath
  }

  if (ext === 'stl') {
    // Intentar preview 3D con qlmanage (macOS)
    const ok = tryQlmanage(filePath, thumbPath)
    if (ok) return thumbPath
  }

  // Fallback: SVG placeholder
  const svgPath = generatePlaceholderSvg(filePath, ext)
  return svgPath
}

function clearThumbsCache() {
  const dir = getThumbsDir()
  let count = 0
  let size = 0
  for (const f of fs.readdirSync(dir)) {
    try {
      const fp = path.join(dir, f)
      size += fs.statSync(fp).size
      fs.unlinkSync(fp)
      count++
    } catch (_) {}
  }
  return { count, size }
}

function getThumbsCacheSize() {
  const dir = getThumbsDir()
  let size = 0
  try {
    for (const f of fs.readdirSync(dir)) {
      try {
        size += fs.statSync(path.join(dir, f)).size
      } catch (_) {}
    }
  } catch (_) {}
  return size
}

module.exports = { generateThumbnail, getThumbPath, generate3dPreviewAsync, clearThumbsCache, getThumbsCacheSize }
