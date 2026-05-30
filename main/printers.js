'use strict'

const { ipcMain, dialog } = require('electron')
const path  = require('path')
const fs    = require('fs')
const https = require('https')
const db    = require('./db')
const { sanitizeString } = require('./security')

const MANIFEST_PATH = path.join(__dirname, 'printer-images-manifest.json')

function _loadManifest() {
  try {
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8')
    const json = JSON.parse(raw)
    return (json && json.images && typeof json.images === 'object') ? json.images : {}
  } catch (_) { return {} }
}

// Bloquea hosts internos para evitar SSRF (loopback, redes privadas, link-local, CGNAT).
function _isBlockedHost(hostname) {
  const h = (hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true
  if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (m) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10)
    if (a === 0 || a === 127 || a === 10) return true
    if (a === 169 && b === 254) return true            // link-local (incl. metadata 169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true  // CGNAT
  }
  return false
}

// Descarga URL https → archivo. Resuelve con la ruta local o null.
function _downloadImage(url, destBase) {
  return new Promise((resolve) => {
    if (!url || typeof url !== 'string') return resolve(null)
    let parsed
    try { parsed = new URL(url) } catch (_) { return resolve(null) }
    // Solo https hacia hosts públicos (anti-SSRF). El redirect se revalida en la llamada recursiva.
    if (parsed.protocol !== 'https:') return resolve(null)
    if (_isBlockedHost(parsed.hostname)) return resolve(null)

    const req = https.get(url, { timeout: 10000, headers: { 'User-Agent': 'Printari/1.0' } }, (res) => {
      // Sigue 1 redirect
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        res.resume()
        return _downloadImage(new URL(res.headers.location, url).href, destBase).then(resolve)
      }
      if (res.statusCode !== 200) { res.resume(); return resolve(null) }
      const ct = String(res.headers['content-type'] || '').toLowerCase()
      const extMap = { 'image/png':'.png','image/jpeg':'.jpg','image/jpg':'.jpg','image/webp':'.webp' }
      const ext = Object.keys(extMap).find(k => ct.startsWith(k))
      if (!ext) { res.resume(); return resolve(null) }
      const len = parseInt(res.headers['content-length'] || '0', 10)
      if (len && len > 10 * 1024 * 1024) { res.resume(); return resolve(null) }

      const dest = destBase + extMap[ext]
      const out = fs.createWriteStream(dest)
      let received = 0
      res.on('data', chunk => {
        received += chunk.length
        if (received > 10 * 1024 * 1024) { req.destroy(); out.destroy(); try { fs.unlinkSync(dest) } catch (_){} resolve(null) }
      })
      res.pipe(out)
      out.on('finish', () => out.close(() => resolve(dest)))
      out.on('error', () => { try { fs.unlinkSync(dest) } catch (_){}; resolve(null) })
    })
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.on('error',   () => resolve(null))
  })
}

function registerPrinterHandlers(mainWindow, userDataPath) {
  const imgDir = path.join(userDataPath, 'printer-images')
  if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true })

  ipcMain.handle('printers:getAll', () => db.getPrinters())

  ipcMain.handle('printers:getById', (_e, id) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    return db.getPrinterById(id)
  })

  ipcMain.handle('printers:create', (_e, data) => {
    const safe = _sanitizePrinterData(data)
    return db.createPrinter(safe)
  })

  ipcMain.handle('printers:update', (_e, id, data) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    const safe = _sanitizePrinterData(data)
    return db.updatePrinter(id, safe)
  })

  ipcMain.handle('printers:delete', (_e, id) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    db.deletePrinter(id)
  })

  ipcMain.handle('printers:setPrincipal', (_e, id) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    return db.setPrincipalPrinter(id)
  })

  ipcMain.handle('printers:toggleFavorite', (_e, id) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    const p = db.getPrinterById(id)
    if (!p) throw new Error('Not found')
    return db.updatePrinter(id, { is_favorite: p.is_favorite ? 0 : 1 })
  })

  ipcMain.handle('printers:getRecentPrints', (_e, id, limit = 5) => {
    if (!Number.isInteger(id)) throw new Error('Invalid id')
    return db.getPrinterRecentPrints(id, Math.min(20, limit || 5))
  })

  ipcMain.handle('printers:checkModelCompat', (_e, printerId, modelId) => {
    if (!Number.isInteger(printerId) || !Number.isInteger(modelId)) throw new Error('Invalid id')
    return db.checkModelCompat(printerId, modelId)
  })

  ipcMain.handle('printers:searchCatalog', (_e, query) => {
    const q = sanitizeString(String(query || ''), 100)
    return db.getPrinterCatalog(q)
  })

  ipcMain.handle('printers:importFromCatalog', async (_e, catalogId, overrides = {}) => {
    if (!Number.isInteger(catalogId)) throw new Error('Invalid id')
    const safe = {
      name:            overrides.name ? sanitizeString(String(overrides.name), 200) : null,
      printer_id_code: overrides.printer_id_code ? sanitizeString(String(overrides.printer_id_code), 100) : null,
    }
    const printer = db.importPrinterFromCatalog(catalogId, safe)
    // Imagen — prioridad: archivo subido > URL override > catalog.image_url > manifest
    if (overrides.image_local_path && typeof overrides.image_local_path === 'string') {
      const src = overrides.image_local_path
      try {
        const stat = fs.statSync(src)
        const ext = path.extname(src).toLowerCase()
        if (stat.size <= 10 * 1024 * 1024 && ['.jpg','.jpeg','.png','.webp'].includes(ext)) {
          const dest = path.join(imgDir, `printer_${printer.id}${ext}`)
          fs.copyFileSync(src, dest)
          db.updatePrinter(printer.id, { custom_image_path: dest })
        }
      } catch (_) {}
    } else {
      const cat = db.getPrinterCatalog().find(c => c.id === catalogId)
      const manifest = _loadManifest()
      const key = cat ? `${cat.brand}::${cat.model}` : null
      const url = (overrides.image_url && String(overrides.image_url)) ||
                  (cat && cat.image_url) ||
                  (key && manifest[key]) ||
                  null
      if (url) {
        const destBase = path.join(imgDir, `printer_${printer.id}`)
        const saved = await _downloadImage(url, destBase)
        if (saved) db.updatePrinter(printer.id, { custom_image_path: saved })
      }
    }
    return db.getPrinterById(printer.id)
  })

  ipcMain.handle('printers:pickImageFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar imagen de impresora',
      filters: [{ name: 'Imágenes', extensions: ['jpg','jpeg','png','webp'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths[0]
  })

  ipcMain.handle('printers:downloadCatalogImage', async (_e, printerId) => {
    if (!Number.isInteger(printerId)) throw new Error('Invalid id')
    const printer = db.getPrinterById(printerId)
    if (!printer) throw new Error('Not found')
    const key = `${printer.brand}::${printer.model}`
    const manifest = _loadManifest()
    const url = manifest[key]
    if (!url) throw new Error(`Sin imagen en el catálogo para ${key}`)
    const destBase = path.join(imgDir, `printer_${printerId}`)
    const saved = await _downloadImage(url, destBase)
    if (!saved) throw new Error('No se pudo descargar la imagen')
    db.updatePrinter(printerId, { custom_image_path: saved })
    return saved
  })

  ipcMain.handle('printers:downloadImageFromUrl', async (_e, printerId, url) => {
    if (!Number.isInteger(printerId)) throw new Error('Invalid id')
    if (!url || typeof url !== 'string') throw new Error('Invalid url')
    const destBase = path.join(imgDir, `printer_${printerId}`)
    const saved = await _downloadImage(url, destBase)
    if (!saved) throw new Error('No se pudo descargar la imagen')
    db.updatePrinter(printerId, { custom_image_path: saved })
    return saved
  })

  ipcMain.handle('printers:uploadImage', async (_e, printerId) => {
    if (!Number.isInteger(printerId)) throw new Error('Invalid id')
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar imagen de impresora',
      filters: [{ name: 'Imágenes', extensions: ['jpg','jpeg','png','webp'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths.length) return null
    const src = result.filePaths[0]
    const stat = fs.statSync(src)
    if (stat.size > 10 * 1024 * 1024) throw new Error('Image too large (max 10MB)')
    const ext = path.extname(src).toLowerCase()
    if (!['.jpg','.jpeg','.png','.webp'].includes(ext)) throw new Error('Invalid file type')
    const dest = path.join(imgDir, `printer_${printerId}${ext}`)
    fs.copyFileSync(src, dest)
    db.updatePrinter(printerId, { custom_image_path: dest })
    return dest
  })
}

function _sanitizePrinterData(data) {
  if (!data || typeof data !== 'object') return {}
  const s = (v, max = 200) => v != null ? sanitizeString(String(v), max) : null
  const n = (v) => { const x = parseFloat(v); return isFinite(x) ? x : null }
  const i = (v) => { const x = parseInt(v); return isFinite(x) ? x : null }
  const b = (v) => v ? 1 : 0
  return {
    name:                 s(data.name, 200),
    brand:                s(data.brand, 100),
    model:                s(data.model, 100),
    type:                 ['fdm','resin'].includes(data.type) ? data.type : 'fdm',
    origin:               ['catalog','custom'].includes(data.origin) ? data.origin : 'catalog',
    status:               ['active','archived'].includes(data.status) ? data.status : 'active',
    is_principal:         b(data.is_principal),
    is_favorite:          b(data.is_favorite),
    volume_x:             n(data.volume_x),
    volume_y:             n(data.volume_y),
    volume_z:             n(data.volume_z),
    nozzle_diameter:      n(data.nozzle_diameter),
    max_hotend_temp:      i(data.max_hotend_temp),
    max_bed_temp:         i(data.max_bed_temp),
    closed_chamber:       b(data.closed_chamber),
    auto_leveling:        b(data.auto_leveling),
    connectivity:         s(data.connectivity),
    display:              s(data.display, 100),
    multicolor_system:    s(data.multicolor_system, 100),
    firmware:             s(data.firmware, 100),
    compatible_nozzles:   _safeJsonArray(data.compatible_nozzles),
    compatible_materials: _safeJsonArray(data.compatible_materials),
    default_slicer:       s(data.default_slicer, 100),
    default_profile:      s(data.default_profile, 200),
    printer_id_code:      s(data.printer_id_code, 100),
    notes:                s(data.notes, 2000),
  }
}

function _safeJsonArray(v) {
  if (!v) return null
  if (typeof v === 'string') {
    try { JSON.parse(v); return v } catch (_) { return null }
  }
  if (Array.isArray(v)) return JSON.stringify(v.map(String))
  return null
}

module.exports = { registerPrinterHandlers }
