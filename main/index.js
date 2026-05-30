'use strict'

const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme } = require('electron')
const path = require('path')
const fs = require('fs')

const db = require('./db')
const security = require('./security')
const scanner = require('./scanner')
const thumbnailer = require('./thumbnailer')
const { registerPrinterHandlers } = require('./printers')
const autotagger = require('./autotagger')
const backup = require('./backup')
const crypto = require('crypto')

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json')

let mainWindow = null
let config = {}

// ─── Config helpers ──────────────────────────────────────────────────────────

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
    }
  } catch (_) {
    config = {}
  }
  if (!config.theme) config.theme = 'system'
  if (!['es', 'en'].includes(config.language)) config.language = detectSystemLanguage()
  return config
}

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2))
}

function detectSystemLanguage() {
  const locale = app.getLocale() || ''
  return locale.startsWith('en') ? 'en' : 'es'
}

// ─── i18n ────────────────────────────────────────────────────────────────────

function getTranslations(lang) {
  const file = path.join(__dirname, '..', 'locales', `${lang}.json`)
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (_) {
    const fallback = path.join(__dirname, '..', 'locales', 'es.json')
    return JSON.parse(fs.readFileSync(fallback, 'utf8'))
  }
}

// ─── Window ──────────────────────────────────────────────────────────────────

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 18 } } : {}),
    backgroundColor: config.theme === 'light' ? '#f0f2f8' : '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    },
    show: false
  })

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; " +
          "script-src 'self'; " +
          "style-src 'self' 'unsafe-inline'; " +
          "font-src 'self'; " +
          "img-src 'self' data: file:; " +
          "worker-src 'self' blob:;"
        ]
      }
    })
  })

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  scanner.setMainWindow(mainWindow)

  return mainWindow
}

// ─── IPC Handlers ────────────────────────────────────────────────────────────

function registerHandlers() {
  // Config
  ipcMain.handle('get-config', () => {
    return {
      ...config,
      version: app.getVersion(),
      isDark: nativeTheme.shouldUseDarkColors
    }
  })

  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Seleccionar carpeta de modelos 3D'
    })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths[0]
  })

  ipcMain.handle('set-watch-folder', async (_e, folderPath) => {
    if (typeof folderPath !== 'string' || !folderPath) throw new Error('Invalid path')
    const resolved = path.resolve(folderPath)
    if (!fs.existsSync(resolved)) throw new Error('Folder does not exist')
    config.watchFolder = resolved
    saveConfig()
    security.setWatchFolder(resolved)
    scanner.stopWatcher()
    scanner.startWatcher(resolved)
    return { ok: true }
  })

  ipcMain.handle('set-language', (_e, lang) => {
    config.language = security.sanitizeLang(lang)
    saveConfig()
    return getTranslations(config.language)
  })

  ipcMain.handle('set-theme', (_e, theme) => {
    config.theme = security.sanitizeTheme(theme)
    saveConfig()
    if (theme === 'dark') nativeTheme.themeSource = 'dark'
    else if (theme === 'light') nativeTheme.themeSource = 'light'
    else nativeTheme.themeSource = 'system'
    return config.theme
  })

  ipcMain.handle('get-translations', () => {
    return {
      translations: getTranslations(config.language || 'es'),
      lang: config.language || 'es'
    }
  })

  // Models
  ipcMain.handle('get-models', (_e, filters = {}) => {
    const safe = {}
    if (filters.search) safe.search = security.sanitizeString(filters.search, 200)
    if (filters.filetype) safe.filetype = security.sanitizeFiletype(filters.filetype)
    if (filters.tag) safe.tag = security.sanitizeString(filters.tag, 100)
    if (filters.collection_id) safe.collection_id = security.sanitizeId(filters.collection_id)
    if (filters.print_status) safe.print_status = ['pending','printing','printed','failed'].includes(filters.print_status) ? filters.print_status : ''
    const VALID_STATUSES = ['new','pending','queued','printed','failed','repeat','discarded','archived']
    if (filters.status) safe.status = VALID_STATUSES.includes(filters.status) ? filters.status : ''
    if (filters.sort) safe.sort = ['date_added', 'name', 'size', 'rating'].includes(filters.sort) ? filters.sort : 'date_added'
    if (filters.rating_min) {
      const rm = parseInt(filters.rating_min, 10)
      if (rm >= 1 && rm <= 5) safe.rating_min = rm
    }
    return db.getModels(safe)
  })

  ipcMain.handle('get-model', (_e, id) => {
    return db.getModel(security.sanitizeId(id))
  })

  ipcMain.handle('update-model', (_e, id, fields) => {
    const safeId = security.sanitizeId(id)
    if (!fields || typeof fields !== 'object') throw new Error('Invalid fields')
    const safe = {}
    const strFields = ['notes', 'description', 'printer', 'print_profile', 'filament', 'print_time', 'print_weight', 'print_date']
    const statusValues = ['pending', 'printing', 'printed', 'failed', '']
    const newStatusValues = ['new','pending','queued','printed','failed','repeat','discarded','archived']
    for (const f of strFields) {
      if (f in fields) safe[f] = security.sanitizeString(fields[f], 500)
    }
    if ('print_status' in fields) {
      if (!statusValues.includes(fields.print_status)) throw new Error('Invalid print_status')
      safe.print_status = fields.print_status
    }
    if ('status' in fields) {
      if (!newStatusValues.includes(fields.status)) throw new Error('Invalid status')
      safe.status = fields.status
    }
    if ('likes_count' in fields) safe.likes_count = security.sanitizeInteger(fields.likes_count)
    if ('downloads_count' in fields) safe.downloads_count = security.sanitizeInteger(fields.downloads_count)
    db.updateModel(safeId, safe)
    db.syncFts(safeId)
    return db.getModel(safeId)
  })

  // Print history
  ipcMain.handle('get-print-history', (_e, modelId) => {
    return db.getPrintHistory(security.sanitizeId(modelId))
  })

  ipcMain.handle('add-print-history', (_e, data) => {
    if (!data || typeof data !== 'object') throw new Error('Invalid data')
    const safeData = {
      model_id:         security.sanitizeId(data.model_id),
      printer_name:     data.printer_name   ? security.sanitizeString(data.printer_name, 200)   : null,
      slicer_name:      data.slicer_name    ? security.sanitizeString(data.slicer_name, 100)    : null,
      profile_name:     data.profile_name   ? security.sanitizeString(data.profile_name, 200)   : null,
      printed_at:       data.printed_at     ? security.sanitizeString(data.printed_at, 30)       : null,
      result:           data.result,
      failure_type:     data.failure_type   ? security.sanitizeString(data.failure_type, 50)    : null,
      failure_notes:    data.failure_notes  ? security.sanitizeString(data.failure_notes, 1000) : null,
      duration_minutes: data.duration_minutes != null ? parseInt(data.duration_minutes, 10) || null : null,
      material_grams:   data.material_grams  != null ? parseFloat(data.material_grams)  || null : null,
      filament_type:    data.filament_type  ? security.sanitizeString(data.filament_type, 100)  : null,
      filament_color_hex: data.filament_color_hex ? security.sanitizeCssColor(data.filament_color_hex) : null
    }
    const entry = db.addPrintHistory(safeData)
    // Sync model status based on result
    const VALID_STATUSES = ['new','pending','queued','printed','failed','repeat','discarded','archived']
    const resultStatusMap = { success: 'printed', failed: 'failed', cancelled: 'pending', partial: 'printed' }
    const newStatus = resultStatusMap[safeData.result]
    if (newStatus && VALID_STATUSES.includes(newStatus)) {
      db.updateModel(safeData.model_id, { status: newStatus, print_status: newStatus === 'printed' ? 'printed' : (newStatus === 'failed' ? 'failed' : 'pending') })
    }
    return { entry, model: db.getModel(safeData.model_id) }
  })

  ipcMain.handle('update-rating', (_e, id, rating) => {
    const safeId = security.sanitizeId(id)
    const safeRating = (rating === null || rating === undefined) ? null : (() => {
      const r = parseInt(rating, 10)
      if (isNaN(r) || r < 1 || r > 5) throw new Error('Invalid rating')
      return r
    })()
    db.updateRating(safeId, safeRating)
    return db.getModel(safeId)
  })

  ipcMain.handle('delete-from-catalog', (_e, id) => {
    db.deleteModel(security.sanitizeId(id))
  })

  ipcMain.handle('rescan', async () => {
    if (!config.watchFolder) throw new Error('No watch folder configured')
    return scanner.scanFolder(config.watchFolder, null)
  })

  ipcMain.handle('rebuild-catalog', async () => {
    if (!config.watchFolder) throw new Error('No watch folder configured')
    return scanner.scanFolder(config.watchFolder, null, { force: true })
  })

  ipcMain.handle('autotag-run-all', () => {
    const models = db.getModels()
    let tagged = 0
    for (const m of models) {
      const existing = db.getModelTags(m.id)
      if (existing.length > 0) continue   // ya tiene tags — no tocar
      const suggested = autotagger.suggestTags(m.filename, m.filepath)
      if (suggested.length) { db.addModelTags(m.id, suggested); tagged++ }
    }
    return { total: models.length, tagged }
  })

  ipcMain.handle('add-model-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '3D Models', extensions: ['stl', '3mf', 'STL', '3MF'] }],
      title: 'Añadir modelo'
    })
    if (result.canceled || !result.filePaths.length) return []
    const models = []
    for (const fp of result.filePaths) {
      if (!security.isValidModelFile(fp)) continue
      const model = await scanner.processFile(fp)
      if (model) models.push(model)
    }
    return models
  })

  // Tags
  ipcMain.handle('get-tags', () => db.getAllTags())

  ipcMain.handle('set-model-tags', (_e, modelId, tags) => {
    const id = security.sanitizeId(modelId)
    if (!Array.isArray(tags)) throw new Error('Tags must be array')
    const safeTags = tags.map(t => security.sanitizeString(t, 50)).filter(Boolean)
    db.setModelTags(id, safeTags)
    db.syncFts(id)
  })

  // Collections
  ipcMain.handle('get-collections', () => db.getAllCollections())

  ipcMain.handle('set-model-collections', (_e, modelId, ids) => {
    const id = security.sanitizeId(modelId)
    if (!Array.isArray(ids)) throw new Error('IDs must be array')
    const safeIds = ids.map(i => security.sanitizeId(i))
    db.setModelCollections(id, safeIds)
  })

  ipcMain.handle('create-collection', (_e, name, color) => {
    const safeName = security.sanitizeString(name, 100)
    const safeColor = security.sanitizeCssColor(color)
    if (!safeName) throw new Error('Name required')
    return db.createCollection(safeName, safeColor)
  })

  // Actions
  ipcMain.handle('open-in-bambu', async (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model) throw new Error('Model not found')
    if (config.watchFolder) security.validatePathInWatchFolder(model.filepath)
    await shell.openExternal(`bambu-connect://open?file=${encodeURIComponent(model.filepath)}`)
  })

  ipcMain.handle('show-in-folder', async (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model) throw new Error('Model not found')
    if (!fs.existsSync(model.filepath)) throw new Error('File not found on disk')
    await shell.showItemInFolder(model.filepath)
  })

  ipcMain.handle('open-with-default-app', async (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model) throw new Error('Model not found')
    if (!fs.existsSync(model.filepath)) throw new Error('File not found on disk')
    const err = await shell.openPath(model.filepath)
    if (err) throw new Error(err)
  })

  ipcMain.handle('open-watch-folder', async () => {
    if (!config.watchFolder) throw new Error('No watch folder configured')
    if (!fs.existsSync(config.watchFolder)) throw new Error('Watch folder does not exist')
    await shell.openPath(config.watchFolder)
  })

  // Thumbnails
  ipcMain.handle('read-model-binary', (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model || !model.filepath) return null
    if (!fs.existsSync(model.filepath)) return null
    const buf = fs.readFileSync(model.filepath)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })

  ipcMain.handle('get-3mf-geometry', (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model || !model.filepath) return null
    const ext = path.extname(model.filepath).toLowerCase()
    if (ext !== '.3mf') return null
    // Guard de zip-bomb: no descomprimir entries > 40 MB ni más de 8 (igual que extractor.js)
    const GEO_LIMIT = 40 * 1024 * 1024
    const readSafe = (zip, entry) => (entry && entry.header.size <= GEO_LIMIT) ? zip.readAsText(entry) : null
    try {
      const AdmZip = require('adm-zip')
      const zip = new AdmZip(model.filepath)
      // Bambu Studio stores geometry in 3D/Objects/object_N.model, not in 3D/3dmodel.model
      const objectEntries = zip.getEntries()
        .filter(e => e.entryName.startsWith('3D/Objects/') && e.entryName.endsWith('.model'))
        .sort((a, b) => a.entryName.localeCompare(b.entryName))
        .slice(0, 8)
      if (objectEntries.length) {
        return objectEntries.map(e => readSafe(zip, e)).filter(Boolean).join('\n') || null
      }
      // Fallback: standard 3MF with geometry in main model file
      return readSafe(zip, zip.getEntry('3D/3dmodel.model'))
    } catch (_) { return null }
  })

  ipcMain.handle('save-stl-thumbnail', (_e, id, dataUrl) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model) return null
    try {
      const crypto = require('crypto')
      const hash = crypto.createHash('md5').update(model.filepath).digest('hex')
      const thumbsDir = path.join(app.getPath('userData'), 'thumbs')
      fs.mkdirSync(thumbsDir, { recursive: true })
      const thumbPath = path.join(thumbsDir, `${hash}.png`)
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null
      const base64 = dataUrl.slice('data:image/png;base64,'.length)
      fs.writeFileSync(thumbPath, Buffer.from(base64, 'base64'))
      db.updateModelThumbnail(model.id, thumbPath)
      return thumbPath
    } catch (_) { return null }
  })

  ipcMain.handle('get-thumbnail-path', (_e, id) => {
    const model = db.getModel(security.sanitizeId(id))
    if (!model || !model.thumbnail_path) return null
    if (!fs.existsSync(model.thumbnail_path)) return null
    return `file://${model.thumbnail_path}`
  })

  // Stats
  ipcMain.handle('get-stats', () => {
    const stats = db.getStats()

    const getDirSizeRecursive = (dir) => {
      let size = 0
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) size += getDirSizeRecursive(full)
          else if (entry.isFile()) size += fs.statSync(full).size
        }
      } catch (_) {}
      return size
    }

    const measureDir = (dirPath) => {
      if (!dirPath || !fs.existsSync(dirPath)) return 0
      try {
        if (process.platform === 'darwin' || process.platform === 'linux') {
          const { execFileSync } = require('child_process')
          const out = execFileSync('du', ['-sk', dirPath], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
          return parseInt(out.split('\t')[0]) * 1024
        }
        return getDirSizeRecursive(dirPath)
      } catch (_) {
        return getDirSizeRecursive(dirPath)
      }
    }

    const getVolumeTotalSize = (dirPath) => {
      if (!dirPath || !fs.existsSync(dirPath)) return 0
      try {
        const st = fs.statfsSync(dirPath)
        return st.blocks * st.bsize
      } catch (_) {
        return 0
      }
    }

    return {
      ...stats,
      watch_folder_size: measureDir(config.watchFolder),
      watch_folder_total: getVolumeTotalSize(config.watchFolder),
      userData_size: measureDir(app.getPath('userData'))
    }
  })

  // Cache
  ipcMain.handle('clear-thumbs-cache', () => {
    const r = thumbnailer.clearThumbsCache()
    db.clearAllThumbnails()
    return r
  })

  // Regenera los thumbnails 3MF que falten (extraídos del ZIP). Los STL los hace el renderer (WebGL).
  ipcMain.handle('regenerate-thumbnails', async () => {
    const models = db.get3mfModelsWithoutThumbnail()
    let done = 0
    for (const m of models) {
      try {
        const thumbPath = await thumbnailer.generateThumbnail(m.filepath)
        if (thumbPath) {
          db.updateModelThumbnail(m.id, thumbPath)
          const model = db.getModel(m.id)
          if (model && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('file-added', model)
        }
      } catch (err) { console.error('regenerate-thumbnails:', m.filepath, err.message) }
      done++
      await new Promise(r => setImmediate(r))
    }
    return { done, total: models.length }
  })
  ipcMain.handle('get-thumbs-cache-size', () => thumbnailer.getThumbsCacheSize())

  // Home dashboard
  ipcMain.handle('get-activity-by-day',   (_, days)   => db.getActivityByDay(days))
  ipcMain.handle('get-unclassified-count', ()         => db.getUnclassifiedCount())
  ipcMain.handle('get-month-summary',     (_, offset) => db.getMonthSummary(offset))

  // Bulk actions
  ipcMain.handle('bulk-add-tags', (_e, ids, tagNames) => {
    if (!Array.isArray(ids) || !Array.isArray(tagNames)) throw new Error('Invalid input')
    const safeIds = ids.map(i => security.sanitizeId(i))
    const safeTags = tagNames.map(t => security.sanitizeString(t, 50)).filter(Boolean)
    if (!safeTags.length) return { tagged: 0 }
    let tagged = 0
    for (const id of safeIds) {
      db.addModelTags(id, safeTags)
      db.syncFts(id)
      tagged++
    }
    return { tagged }
  })

  ipcMain.handle('bulk-add-collections', (_e, ids, collectionIds) => {
    if (!Array.isArray(ids) || !Array.isArray(collectionIds)) throw new Error('Invalid input')
    const safeIds = ids.map(i => security.sanitizeId(i))
    const safeCols = collectionIds.map(i => security.sanitizeId(i))
    if (!safeCols.length) return { updated: 0 }
    const dbHandle = db.getDb()
    const insert = dbHandle.prepare('INSERT OR IGNORE INTO model_collections (model_id, collection_id) VALUES (?, ?)')
    let updated = 0
    dbHandle.transaction(() => {
      for (const mid of safeIds) {
        for (const cid of safeCols) insert.run(mid, cid)
        updated++
      }
    })()
    return { updated }
  })

  ipcMain.handle('bulk-set-status', (_e, ids, status) => {
    if (!Array.isArray(ids)) throw new Error('Invalid input')
    const VALID = ['new','pending','queued','printed','failed','repeat','discarded','archived']
    if (!VALID.includes(status)) throw new Error('Invalid status')
    const safeIds = ids.map(i => security.sanitizeId(i))
    const print_status = status === 'printed' ? 'printed' : (status === 'failed' ? 'failed' : 'pending')
    let updated = 0
    for (const id of safeIds) {
      db.updateModel(id, { status, print_status })
      updated++
    }
    return { updated }
  })

  ipcMain.handle('bulk-queue-add', (_e, ids) => {
    if (!Array.isArray(ids)) throw new Error('Invalid input')
    const safeIds = ids.map(i => security.sanitizeId(i))
    let added = 0
    for (const id of safeIds) {
      const r = db.addToQueue(id, '')
      if (r.changes) added++
    }
    return { added, total: safeIds.length }
  })

  ipcMain.handle('bulk-delete', (_e, ids) => {
    if (!Array.isArray(ids)) throw new Error('Invalid input')
    const safeIds = ids.map(i => security.sanitizeId(i))
    let deleted = 0
    for (const id of safeIds) {
      db.deleteModel(id)
      deleted++
    }
    return { deleted }
  })

  // Backup
  ipcMain.handle('backup-export', async () => {
    const data = backup.exportCatalog(db.getDb(), app.getVersion())
    const stamp = new Date().toISOString().slice(0,10)
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar catálogo',
      defaultPath: `printari-backup-${stamp}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2))
    const stats = fs.statSync(result.filePath)
    return {
      ok: true, path: result.filePath, size: stats.size,
      counts: {
        models: data.models.length,
        tags: new Set(data.model_tags.map(x => x.tag_name)).size,
        collections: data.collections.length,
        history: data.print_history.length,
        printers: data.printers.length
      }
    }
  })

  ipcMain.handle('backup-import', async (_e, opts = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar catálogo',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    const filePath = result.filePaths[0]
    const stats = fs.statSync(filePath)
    if (stats.size > 200 * 1024 * 1024) throw new Error('Backup file too large (>200MB)')
    let json
    try { json = JSON.parse(fs.readFileSync(filePath, 'utf8')) }
    catch (e) { throw new Error('Invalid JSON: ' + e.message) }
    const mode = opts.mode === 'overwrite' ? 'overwrite' : 'merge'
    const importStats = backup.importCatalog(db.getDb(), json, { mode })
    return { ok: true, mode, path: filePath, stats: importStats }
  })

  ipcMain.handle('backup-list-auto', () => backup.listAutoBackups(app.getPath('userData')))

  // ─── Duplicates ──────────────────────────────────────────────────────────────
  ipcMain.handle('duplicates-scan', async () => {
    const pending = db.getModelsWithoutHash()
    let done = 0
    for (const row of pending) {
      try {
        const hash = await new Promise((resolve, reject) => {
          const h = crypto.createHash('sha1')
          const stream = fs.createReadStream(row.filepath)
          stream.on('data', chunk => h.update(chunk))
          stream.on('end', () => resolve(h.digest('hex')))
          stream.on('error', reject)
        })
        db.updateModelHash(row.id, hash)
      } catch (_) {}
      done++
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('duplicates-scan-progress', { done, total: pending.length })
      }
    }
    return { done, total: pending.length }
  })

  ipcMain.handle('duplicates-groups', () => db.getDuplicateGroups())

  // ─── Projects ────────────────────────────────────────────────────────────────
  ipcMain.handle('projects-get-all', (_e, opts = {}) => db.getProjects(opts || {}))
  ipcMain.handle('projects-get-by-id', (_e, id) => db.getProjectById(security.sanitizeId(id)))
  ipcMain.handle('projects-create', (_e, data) => {
    const safe = {
      name: security.sanitizeString(data.name || '', 120).trim(),
      description: security.sanitizeString(data.description || '', 1000),
      status: ['planning','in_progress','paused','completed','archived'].includes(data.status) ? data.status : 'planning',
      target_date: data.target_date || null,
      color: security.sanitizeCssColor(data.color) || '#7c3aed'
    }
    if (!safe.name) throw new Error('El nombre del proyecto es obligatorio')
    return db.createProject(safe)
  })
  ipcMain.handle('projects-update', (_e, id, fields) => {
    const safeId = security.sanitizeId(id)
    const safe = {}
    if ('name' in fields) safe.name = security.sanitizeString(fields.name, 120).trim()
    if ('description' in fields) safe.description = security.sanitizeString(fields.description, 1000)
    if ('status' in fields && ['planning','in_progress','paused','completed','archived'].includes(fields.status)) safe.status = fields.status
    if ('target_date' in fields) safe.target_date = fields.target_date || null
    if ('color' in fields) safe.color = security.sanitizeCssColor(fields.color) || '#7c3aed'
    return db.updateProject(safeId, safe)
  })
  ipcMain.handle('projects-delete', (_e, id) => { db.deleteProject(security.sanitizeId(id)); return true })
  ipcMain.handle('projects-add-model', (_e, projectId, modelId, opts = {}) => {
    const safeOpts = {
      quantity_needed: Math.max(1, Math.min(9999, parseInt(opts.quantity_needed, 10) || 1)),
      notes: security.sanitizeString(opts.notes || '', 500)
    }
    return db.addModelToProject(security.sanitizeId(projectId), security.sanitizeId(modelId), safeOpts)
  })
  ipcMain.handle('projects-remove-model', (_e, projectId, modelId) => {
    db.removeModelFromProject(security.sanitizeId(projectId), security.sanitizeId(modelId))
    return true
  })
  ipcMain.handle('projects-update-model', (_e, projectId, modelId, fields) => {
    const safe = {}
    if ('quantity_needed' in fields)  safe.quantity_needed  = Math.max(1, Math.min(9999, parseInt(fields.quantity_needed, 10) || 1))
    if ('quantity_printed' in fields) safe.quantity_printed = Math.max(0, parseInt(fields.quantity_printed, 10) || 0)
    if ('notes' in fields)            safe.notes            = security.sanitizeString(fields.notes, 500)
    db.updateProjectModel(security.sanitizeId(projectId), security.sanitizeId(modelId), safe)
    return true
  })
  ipcMain.handle('projects-increment-printed', (_e, projectId, modelId, delta = 1) => {
    const d = Math.max(-100, Math.min(100, parseInt(delta, 10) || 1))
    db.incrementProjectModelPrinted(security.sanitizeId(projectId), security.sanitizeId(modelId), d)
    return true
  })
  ipcMain.handle('projects-for-model', (_e, modelId) => db.getProjectsForModel(security.sanitizeId(modelId)))

  ipcMain.handle('duplicates-cleanup', (_e, ids) => {
    if (!Array.isArray(ids)) return { deleted: 0 }
    const safeIds = ids.map(id => security.sanitizeId(id)).filter(Boolean)
    let deleted = 0
    for (const id of safeIds) {
      try { db.deleteModel(id); deleted++ } catch (_) {}
    }
    return { deleted }
  })

  // Print queue
  ipcMain.handle('queue-get',          ()                    => db.getQueue())
  ipcMain.handle('queue-add',          (_, id, note)         => db.addToQueue(security.sanitizeId(id), security.sanitizeString(note, 200)))
  ipcMain.handle('queue-remove',       (_, queueId)          => db.removeFromQueue(security.sanitizeId(queueId)))
  ipcMain.handle('queue-mark-printed', (_, queueId, modelId) => db.markQueueItemPrinted(security.sanitizeId(queueId), security.sanitizeId(modelId)))
  ipcMain.handle('queue-reorder',      (_, items)            => {
    if (!Array.isArray(items)) throw new Error('Invalid items')
    return db.reorderQueue(items.map(i => ({ queueId: security.sanitizeId(i.queueId), position: security.sanitizeInteger(i.position) })))
  })
  ipcMain.handle('queue-promote',      (_, queueId)          => db.promoteToNext(security.sanitizeId(queueId)))
  ipcMain.handle('queue-update-note',  (_, queueId, note)    => db.updateQueueNote(security.sanitizeId(queueId), security.sanitizeString(note, 200)))
  ipcMain.handle('queue-total-time',   ()                    => db.getQueueTotalTime())
}

// ─── App lifecycle ────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  loadConfig()
  db.init()

  if (config.watchFolder && fs.existsSync(config.watchFolder)) {
    security.setWatchFolder(config.watchFolder)
  }

  if (config.theme === 'dark') nativeTheme.themeSource = 'dark'
  else if (config.theme === 'light') nativeTheme.themeSource = 'light'
  else nativeTheme.themeSource = 'system'

  registerHandlers()
  createWindow()
  registerPrinterHandlers(mainWindow, app.getPath('userData'))

  // Backup automático diario (no bloqueante)
  Promise.resolve(backup.runDailyBackup(db.getDb(), app.getPath('userData')))
    .then(r => { if (r && r.ok) console.log('[backup] auto OK:', r.path) })
    .catch(err => console.error('[backup] auto error:', err.message))

  if (config.watchFolder && fs.existsSync(config.watchFolder)) {
    scanner.startWatcher(config.watchFolder)
  }
})

app.on('window-all-closed', () => {
  scanner.stopWatcher()
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})
