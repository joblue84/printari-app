'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('printari', {
  // Config
  getConfig: () => ipcRenderer.invoke('get-config'),
  setWatchFolder: (p) => ipcRenderer.invoke('set-watch-folder', p),
  setLanguage: (lang) => ipcRenderer.invoke('set-language', lang),
  setTheme: (theme) => ipcRenderer.invoke('set-theme', theme),
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Models
  getModels: (filters) => ipcRenderer.invoke('get-models', filters),
  getModel: (id) => ipcRenderer.invoke('get-model', id),
  updateModel: (id, fields) => ipcRenderer.invoke('update-model', id, fields),
  deleteFromCatalog: (id) => ipcRenderer.invoke('delete-from-catalog', id),
  updateRating: (id, rating) => ipcRenderer.invoke('update-rating', id, rating),
  getPrintHistory: (id) => ipcRenderer.invoke('get-print-history', id),
  addPrintHistory: (data) => ipcRenderer.invoke('add-print-history', data),
  rescan:         () => ipcRenderer.invoke('rescan'),
  rebuildCatalog: () => ipcRenderer.invoke('rebuild-catalog'),
  autotagRunAll:  () => ipcRenderer.invoke('autotag-run-all'),

  // Tags
  getTags: () => ipcRenderer.invoke('get-tags'),
  setModelTags: (modelId, tags) => ipcRenderer.invoke('set-model-tags', modelId, tags),

  // Collections
  getCollections: () => ipcRenderer.invoke('get-collections'),
  setModelCollections: (modelId, ids) => ipcRenderer.invoke('set-model-collections', modelId, ids),
  createCollection: (name, color) => ipcRenderer.invoke('create-collection', name, color),

  // Actions
  openInBambu: (id) => ipcRenderer.invoke('open-in-bambu', id),
  openWithDefaultApp: (id) => ipcRenderer.invoke('open-with-default-app', id),
  openWatchFolder: () => ipcRenderer.invoke('open-watch-folder'),
  showInFolder: (id) => ipcRenderer.invoke('show-in-folder', id),
  addModelFile: () => ipcRenderer.invoke('add-model-file'),

  // Thumbnails
  getThumbnailPath: (id) => ipcRenderer.invoke('get-thumbnail-path', id),
  readModelBinary: (id) => ipcRenderer.invoke('read-model-binary', id),
  get3mfGeometry: (id) => ipcRenderer.invoke('get-3mf-geometry', id),
  saveStlThumbnail: (id, dataUrl) => ipcRenderer.invoke('save-stl-thumbnail', id, dataUrl),

  // Stats
  getStats: () => ipcRenderer.invoke('get-stats'),

  // Home dashboard
  getActivityByDay:     (days)          => ipcRenderer.invoke('get-activity-by-day', days),
  getUnclassifiedCount: ()              => ipcRenderer.invoke('get-unclassified-count'),
  getMonthSummary:      (offset)        => ipcRenderer.invoke('get-month-summary', offset),

  // Print queue
  queueGet:         ()              => ipcRenderer.invoke('queue-get'),
  queueAdd:         (id, note)      => ipcRenderer.invoke('queue-add', id, note),
  queueRemove:      (queueId)       => ipcRenderer.invoke('queue-remove', queueId),
  queueMarkPrinted: (queueId, mid)  => ipcRenderer.invoke('queue-mark-printed', queueId, mid),
  queueReorder:     (items)         => ipcRenderer.invoke('queue-reorder', items),
  queuePromote:     (queueId)       => ipcRenderer.invoke('queue-promote', queueId),
  queueUpdateNote:  (qId, note)     => ipcRenderer.invoke('queue-update-note', qId, note),
  queueTotalTime:   ()              => ipcRenderer.invoke('queue-total-time'),

  // Cache
  clearThumbsCache: () => ipcRenderer.invoke('clear-thumbs-cache'),
  getThumbsCacheSize: () => ipcRenderer.invoke('get-thumbs-cache-size'),
  regenerateThumbnails: () => ipcRenderer.invoke('regenerate-thumbnails'),

  // Backup
  backupExport:   ()       => ipcRenderer.invoke('backup-export'),
  backupImport:   (opts)   => ipcRenderer.invoke('backup-import', opts || {}),
  backupListAuto: ()       => ipcRenderer.invoke('backup-list-auto'),

  // Bulk actions
  bulkAddTags:        (ids, tags) => ipcRenderer.invoke('bulk-add-tags', ids, tags),
  bulkAddCollections: (ids, cids) => ipcRenderer.invoke('bulk-add-collections', ids, cids),
  bulkSetStatus:      (ids, st)   => ipcRenderer.invoke('bulk-set-status', ids, st),
  bulkQueueAdd:       (ids)       => ipcRenderer.invoke('bulk-queue-add', ids),
  bulkDelete:         (ids)       => ipcRenderer.invoke('bulk-delete', ids),

  // Duplicates
  duplicatesScan:    ()    => ipcRenderer.invoke('duplicates-scan'),
  duplicatesGroups:  ()    => ipcRenderer.invoke('duplicates-groups'),
  duplicatesCleanup: (ids) => ipcRenderer.invoke('duplicates-cleanup', ids),

  // Projects
  projects: {
    getAll:           (opts)              => ipcRenderer.invoke('projects-get-all', opts || {}),
    getById:          (id)                => ipcRenderer.invoke('projects-get-by-id', id),
    create:           (data)              => ipcRenderer.invoke('projects-create', data),
    update:           (id, fields)        => ipcRenderer.invoke('projects-update', id, fields),
    delete:           (id)                => ipcRenderer.invoke('projects-delete', id),
    addModel:         (pId, mId, opts)    => ipcRenderer.invoke('projects-add-model', pId, mId, opts || {}),
    removeModel:      (pId, mId)          => ipcRenderer.invoke('projects-remove-model', pId, mId),
    updateModel:      (pId, mId, fields)  => ipcRenderer.invoke('projects-update-model', pId, mId, fields),
    incrementPrinted: (pId, mId, delta)   => ipcRenderer.invoke('projects-increment-printed', pId, mId, delta || 1),
    forModel:         (mId)               => ipcRenderer.invoke('projects-for-model', mId)
  },

  // Translations
  getTranslations: () => ipcRenderer.invoke('get-translations'),

  // Printers
  printers: {
    getAll:             ()              => ipcRenderer.invoke('printers:getAll'),
    getById:            (id)            => ipcRenderer.invoke('printers:getById', id),
    create:             (data)          => ipcRenderer.invoke('printers:create', data),
    update:             (id, data)      => ipcRenderer.invoke('printers:update', id, data),
    delete:             (id)            => ipcRenderer.invoke('printers:delete', id),
    setPrincipal:       (id)            => ipcRenderer.invoke('printers:setPrincipal', id),
    toggleFavorite:     (id)            => ipcRenderer.invoke('printers:toggleFavorite', id),
    getRecentPrints:    (id, limit)     => ipcRenderer.invoke('printers:getRecentPrints', id, limit),
    checkModelCompat:   (pId, mId)      => ipcRenderer.invoke('printers:checkModelCompat', pId, mId),
    searchCatalog:      (query)         => ipcRenderer.invoke('printers:searchCatalog', query),
    importFromCatalog:  (catalogId, overrides) => ipcRenderer.invoke('printers:importFromCatalog', catalogId, overrides || {}),
    uploadImage:        (id)            => ipcRenderer.invoke('printers:uploadImage', id),
    downloadCatalogImage: (id)          => ipcRenderer.invoke('printers:downloadCatalogImage', id),
    downloadImageFromUrl: (id, url)     => ipcRenderer.invoke('printers:downloadImageFromUrl', id, url),
    pickImageFile:        ()            => ipcRenderer.invoke('printers:pickImageFile'),
  },

  // Events
  onFileAdded: (cb) => {
    ipcRenderer.on('file-added', (_e, model) => cb(model))
  },
  onFileRemoved: (cb) => {
    ipcRenderer.on('file-removed', (_e, fp) => cb(fp))
  },
  onScanProgress: (cb) => {
    ipcRenderer.on('scan-progress', (_e, progress) => cb(progress))
  },
  onDuplicatesScanProgress: (cb) => {
    ipcRenderer.on('duplicates-scan-progress', (_e, progress) => cb(progress))
  }
})
