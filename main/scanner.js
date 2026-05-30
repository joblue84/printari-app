'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const db = require('./db')
const extractor = require('./extractor')
const thumbnailer = require('./thumbnailer')
const security = require('./security')
const autotagger = require('./autotagger')

function computeHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1')
    const stream = fs.createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

let watcher = null
let mainWindow = null

const MAX_FILE_SIZE = 500 * 1024 * 1024 // 500 MB

function setMainWindow(win) {
  mainWindow = win
}

function emit(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data)
  }
}

async function processFile(filePath, { force = false } = {}) {
  try {
    if (!security.isValidModelFile(filePath)) return null

    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.isSymbolicLink()) return null
    if (stat.size > MAX_FILE_SIZE) return null

    const filename = path.basename(filePath)
    const ext = path.extname(filePath).toLowerCase().slice(1)
    const existing = db.getModelByPath(filePath)

    if (!force && existing && existing.mtime === Math.floor(stat.mtimeMs)) {
      return existing
    }

    const meta = extractor.extract(filePath)
    const metadataJson = JSON.stringify(meta)

    // Map extracted fields to DB columns (only for 3MF; STL has no print metadata)
    const autoFields = {}
    if (ext === '3mf') {
      if (meta.printerModel)      autoFields.printer      = meta.printerModel
      if (meta.printProfile)      autoFields.print_profile = meta.printProfile
      if (meta.filamentTypes?.length) {
        const nozzle = meta.nozzleDiameter ? ` (Ø${meta.nozzleDiameter}mm)` : ''
        autoFields.filament = meta.filamentTypes.join(', ') + nozzle
      }
      if (meta.printTimeMinutes) {
        const h = Math.floor(meta.printTimeMinutes / 60)
        const m = meta.printTimeMinutes % 60
        autoFields.print_time = h > 0 ? `${h}h ${m}m` : `${m}m`
      }
      if (meta.totalWeightG != null) autoFields.print_weight = `${meta.totalWeightG}g`
    }

    // Compute hash only for new files or when forced — skip if hash already exists
    let contentHash = existing?.content_hash || null
    if (!contentHash || force) {
      try { contentHash = await computeHash(filePath) } catch (_) {}
    }

    const result = db.upsertModel({
      filename,
      filepath: filePath,
      filetype: ext,
      filesize: stat.size,
      mtime: Math.floor(stat.mtimeMs),
      thumbnail_path: null,
      metadata: metadataJson,
      content_hash: contentHash,
      ...autoFields
    }, { force })

    const modelId = result.lastInsertRowid || existing?.id
    if (modelId) db.syncFts(modelId)

    // Auto-etiquetado: solo en archivos nuevos o sin tags
    if (modelId && (!existing || db.getModelTags(modelId).length === 0)) {
      const suggested = autotagger.suggestTags(filename, filePath)
      if (suggested.length) db.addModelTags(modelId, suggested)
    }

    // Generate thumbnail async
    thumbnailer.generateThumbnail(filePath).then(thumbPath => {
      if (thumbPath && modelId) {
        db.updateModelThumbnail(modelId, thumbPath)
        const model = db.getModel(modelId)
        if (model) emit('file-added', model)
      }
    }).catch(() => {
      if (modelId) {
        const model = db.getModel(modelId)
        if (model) emit('file-added', model)
      }
    })

    return db.getModel(modelId) || db.getModelByPath(filePath)
  } catch (err) {
    console.error('processFile error:', filePath, err.message)
    return null
  }
}

async function scanFolder(folder, onProgress, { force = false } = {}) {
  const chokidar = require('chokidar')

  return new Promise((resolve) => {
    let found = 0
    let processed = 0
    const files = []

    const scanner = chokidar.watch(folder, {
      persistent: false,
      ignoreInitial: false,
      followSymlinks: false,
      depth: 99,
      ignored: /(^|[/\\])\../
    })

    scanner.on('add', (fp) => {
      if (security.isValidModelFile(fp)) {
        files.push(fp)
        found++
        if (onProgress) onProgress({ found, processed })
      }
    })

    scanner.on('ready', async () => {
      await scanner.close()

      for (const fp of files) {
        await processFile(fp, { force })
        processed++
        if (onProgress) onProgress({ found, processed })
        emit('scan-progress', { found, processed })
        // Yield to event loop to avoid blocking the UI
        await new Promise(resolve => setImmediate(resolve))
      }

      resolve({ found, processed })
    })

    scanner.on('error', (err) => {
      console.error('Scanner error:', err.message)
    })
  })
}

function startWatcher(folder) {
  stopWatcher()

  const chokidar = require('chokidar')
  watcher = chokidar.watch(folder, {
    persistent: true,
    ignoreInitial: true,
    followSymlinks: false,
    depth: 99,
    ignored: /(^|[/\\])\../,
    awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 }
  })

  let addQueue = []
  let addTimer = null

  const flushAdds = async () => {
    const batch = [...addQueue]
    addQueue = []
    for (const fp of batch) {
      const model = await processFile(fp)
      if (model) emit('file-added', model)
    }
  }

  watcher.on('add', (fp) => {
    if (security.isValidModelFile(fp)) {
      addQueue.push(fp)
      clearTimeout(addTimer)
      addTimer = setTimeout(flushAdds, 500)
    }
  })

  watcher.on('unlink', (fp) => {
    const model = db.getModelByPath(fp)
    if (model) {
      emit('file-removed', fp)
    }
  })

  watcher.on('error', (err) => {
    console.error('Watcher error:', err.message)
  })
}

function stopWatcher() {
  if (watcher) {
    watcher.close()
    watcher = null
  }
}

module.exports = { setMainWindow, scanFolder, startWatcher, stopWatcher, processFile }
