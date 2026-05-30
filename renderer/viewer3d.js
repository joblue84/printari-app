'use strict'

import * as THREE from './vendor/three.module.min.js'
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js'

// ─── STL parser ──────────────────────────────────────────────────────────────

function parseSTL(buffer) {
  // Detect ASCII vs binary: binary STL never starts with "solid " as ASCII
  const header = new Uint8Array(buffer, 0, 5)
  const isAscii = header[0] === 115 && header[1] === 111 && header[2] === 108 &&
                  header[3] === 105 && header[4] === 100
  // Extra check: binary files always have exactly 80+4+50*n bytes
  const view = new DataView(buffer)
  const triCount = view.getUint32(80, true)
  const expectedSize = 84 + triCount * 50
  if (isAscii && buffer.byteLength !== expectedSize) {
    return parseASCIISTL(buffer)
  }
  return parseBinarySTL(buffer)
}

function parseBinarySTL(buffer) {
  const view = new DataView(buffer)
  const triCount = view.getUint32(80, true)
  const positions = new Float32Array(triCount * 9)
  const normals = new Float32Array(triCount * 9)
  let offset = 84
  for (let i = 0; i < triCount; i++) {
    const nx = view.getFloat32(offset, true)
    const ny = view.getFloat32(offset + 4, true)
    const nz = view.getFloat32(offset + 8, true)
    offset += 12
    const base = i * 9
    for (let v = 0; v < 3; v++) {
      positions[base + v * 3]     = view.getFloat32(offset, true)
      positions[base + v * 3 + 1] = view.getFloat32(offset + 4, true)
      positions[base + v * 3 + 2] = view.getFloat32(offset + 8, true)
      normals[base + v * 3]     = nx
      normals[base + v * 3 + 1] = ny
      normals[base + v * 3 + 2] = nz
      offset += 12
    }
    offset += 2
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  return geo
}

function parseASCIISTL(buffer) {
  const text = new TextDecoder().decode(buffer)
  const positions = []
  const normals = []
  let nx = 0, ny = 0, nz = 0
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (t.startsWith('facet normal')) {
      const p = t.split(/\s+/)
      nx = parseFloat(p[2]); ny = parseFloat(p[3]); nz = parseFloat(p[4])
    } else if (t.startsWith('vertex ')) {
      const p = t.split(/\s+/)
      positions.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3]))
      normals.push(nx, ny, nz)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  return geo
}

// ─── 3MF parser ──────────────────────────────────────────────────────────────

function parse3MF(xmlString) {
  const doc = new DOMParser().parseFromString(xmlString, 'text/xml')
  const ns = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'

  // Try namespace-aware query first, fallback to plain
  function qAll(parent, tag) {
    let r = parent.getElementsByTagNameNS(ns, tag)
    if (!r.length) r = parent.getElementsByTagName(tag)
    return r
  }

  const allPositions = []
  const allIndices = []

  const objects = qAll(doc, 'object')
  for (const obj of objects) {
    const meshes = qAll(obj, 'mesh')
    for (const mesh of meshes) {
      const vertBase = allPositions.length / 3
      for (const v of qAll(mesh, 'vertex')) {
        allPositions.push(
          parseFloat(v.getAttribute('x')),
          parseFloat(v.getAttribute('y')),
          parseFloat(v.getAttribute('z'))
        )
      }
      for (const tri of qAll(mesh, 'triangle')) {
        allIndices.push(
          parseInt(tri.getAttribute('v1')) + vertBase,
          parseInt(tri.getAttribute('v2')) + vertBase,
          parseInt(tri.getAttribute('v3')) + vertBase
        )
      }
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(allPositions, 3))
  geo.setIndex(allIndices)
  geo.computeVertexNormals()
  return geo
}

// ─── Scene setup ─────────────────────────────────────────────────────────────

function buildScene(container, geometry, onFirstRender) {
  const w = container.clientWidth || 400
  const h = container.clientHeight || 280

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(w, h)
  renderer.setClearColor(0x13141f, 1)
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()

  scene.add(new THREE.AmbientLight(0xffffff, 0.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.2)
  sun.position.set(1, 2, 3)
  scene.add(sun)
  const fill = new THREE.DirectionalLight(0x8899ff, 0.4)
  fill.position.set(-2, -1, -2)
  scene.add(fill)

  const material = new THREE.MeshStandardMaterial({ color: 0x7c6ef7, metalness: 0.15, roughness: 0.55 })
  const mesh = new THREE.Mesh(geometry, material)

  geometry.computeBoundingBox()
  const box = geometry.boundingBox
  const center = new THREE.Vector3()
  box.getCenter(center)
  geometry.translate(-center.x, -center.y, -center.z)

  scene.add(mesh)

  const size = new THREE.Vector3()
  box.getSize(size)
  const maxDim = Math.max(size.x, size.y, size.z) || 1

  const camera = new THREE.PerspectiveCamera(45, w / h, maxDim * 0.001, maxDim * 100)
  camera.position.set(maxDim * 1.0, maxDim * 0.6, maxDim * 1.6)
  camera.lookAt(0, 0, 0)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.07
  controls.minDistance = maxDim * 0.1
  controls.maxDistance = maxDim * 10

  let firstRender = true
  let rafId

  function animate() {
    rafId = requestAnimationFrame(animate)
    controls.update()
    renderer.render(scene, camera)
    if (firstRender) {
      firstRender = false
      if (onFirstRender) onFirstRender(renderer.domElement)
    }
  }
  animate()

  const ro = new ResizeObserver(() => {
    const nw = container.clientWidth
    const nh = container.clientHeight
    if (!nw || !nh) return
    camera.aspect = nw / nh
    camera.updateProjectionMatrix()
    renderer.setSize(nw, nh)
  })
  ro.observe(container)

  return function destroy() {
    cancelAnimationFrame(rafId)
    ro.disconnect()
    renderer.dispose()
    geometry.dispose()
    material.dispose()
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

const _cleanups = new WeakMap()

window.Viewer3D = {
  async init(container, model) {
    // Destroy previous viewer if any
    const prev = _cleanups.get(container)
    if (prev) { prev(); container.innerHTML = '' }

    container.innerHTML = '<div class="viewer3d-spinner"></div>'

    try {
      let geometry

      if (model.filetype === 'stl') {
        const buffer = await window.printari.readModelBinary(model.id)
        if (!buffer) throw new Error('No binary data')
        geometry = parseSTL(buffer)
      } else {
        const xml = await window.printari.get3mfGeometry(model.id)
        if (!xml) throw new Error('No 3MF geometry')
        geometry = parse3MF(xml)
      }

      container.innerHTML = ''

      const onFirstRender = model.filetype === 'stl'
        ? (canvas) => {
            try {
              const dataUrl = canvas.toDataURL('image/png')
              window.printari.saveStlThumbnail(model.id, dataUrl).then(thumbPath => {
                if (!thumbPath) return
                const img = document.querySelector(`.model-card[data-id="${model.id}"] .card-thumb-wrap img`)
                if (img) img.src = `file://${thumbPath}?t=${Date.now()}`
              })
            } catch (_) {}
          }
        : null

      const destroy = buildScene(container, geometry, onFirstRender)
      _cleanups.set(container, destroy)
    } catch (e) {
      container.innerHTML = '<div class="viewer3d-error">No se pudo cargar el modelo 3D</div>'
      console.error('[Viewer3D]', e)
    }
  },

  destroy(container) {
    const fn = _cleanups.get(container)
    if (fn) { fn(); container.innerHTML = ''; _cleanups.delete(container) }
  },

  // Genera thumbnail STL en background sin mostrarlo al usuario
  generateThumbnail(model) {
    if (model.filetype !== 'stl') return Promise.resolve(null)

    return new Promise((resolve) => {
      const container = document.createElement('div')
      container.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:400px;height:300px;pointer-events:none;overflow:hidden'
      document.body.appendChild(container)

      let destroyScene = null
      let done = false

      function cleanup(result) {
        if (done) return
        done = true
        if (destroyScene) { destroyScene(); destroyScene = null }
        container.remove()
        resolve(result)
      }

      const timeout = setTimeout(() => cleanup(null), 10000)

      window.printari.readModelBinary(model.id).then(buffer => {
        if (!buffer) { clearTimeout(timeout); cleanup(null); return }

        let geometry
        try { geometry = parseSTL(buffer) } catch (_) { clearTimeout(timeout); cleanup(null); return }

        destroyScene = buildScene(container, geometry, (canvas) => {
          clearTimeout(timeout)
          try {
            const dataUrl = canvas.toDataURL('image/png')
            window.printari.saveStlThumbnail(model.id, dataUrl).then(thumbPath => {
              if (thumbPath) {
                // Actualizar la tarjeta en el grid si todavía está visible
                const wrap = document.querySelector(`.model-card[data-id="${model.id}"] .card-thumb-wrap`)
                if (wrap) wrap.innerHTML = `<img class="card-thumb" src="file://${thumbPath}?t=${Date.now()}" alt="" loading="lazy" onerror="this.style.display='none'">`
                // Actualizar el modelo en memoria para que no se regenere
                const m = window._printariState?.models?.find(m => m.id === model.id)
                if (m) m.thumbnail_path = thumbPath
              }
              cleanup(thumbPath)
            }).catch(() => cleanup(null))
          } catch (_) { cleanup(null) }
        })
      }).catch(() => { clearTimeout(timeout); cleanup(null) })
    })
  }
}
