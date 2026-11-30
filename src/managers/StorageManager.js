const DB_NAME = '3d-editor'
// Bumped to 2 to add the replays store. onupgradeneeded only CREATES what is
// missing, so an existing database keeps every saved project untouched.
const DB_VERSION = 2
const STORE = 'projects'
const REPLAY_STORE = 'replays'

class StorageManager {
  constructor() {
    this.db = null
    this._timer = null
  }

  async _open() {
    if (this.db) return this.db
    // Private/embedded modes can lack IndexedDB — fail with a clear message
    // instead of a ReferenceError; the editor keeps working without local saves.
    if (typeof indexedDB === 'undefined') throw new Error('Local storage (IndexedDB) is unavailable in this browser mode — use File → Export to keep your work')
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = (e) => {
        const db = e.target.result
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'projectId' })
        }
        if (!db.objectStoreNames.contains(REPLAY_STORE)) {
          db.createObjectStore(REPLAY_STORE, { keyPath: 'id' })
        }
      }
      req.onsuccess = (e) => { this.db = e.target.result; resolve(this.db) }
      req.onerror = (e) => reject(e.target.error)
    })
  }

  async saveProject(data) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ ...data, modified: new Date().toISOString() })
      // Remember the last-saved fingerprint so autosave can skip no-op writes,
      // whether the save came from autosave OR the manual Save button.
      tx.oncomplete = () => { this._lastSaved = this._serialize(data); resolve(data.projectId) }
      tx.onerror = (e) => reject(e.target.error)
    })
  }

  // Stable fingerprint of a project (created/modified change every snapshot, so
  // they're excluded — otherwise every autosave would look "changed").
  _serialize(data) {
    try { return JSON.stringify({ ...data, created: undefined, modified: undefined }) } catch { return null }
  }

  // Broadcast autosave status so the header indicator can reflect it.
  _emitStatus(state) {
    try { window.dispatchEvent(new CustomEvent('constructa:autosave', { detail: { state, at: Date.now() } })) } catch { /* SSR/no-window */ }
  }

  async loadProject(id) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(id)
      req.onsuccess = (e) => resolve(e.target.result)
      req.onerror = (e) => reject(e.target.error)
    })
  }

  async deleteProject(id) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = (e) => reject(e.target.error)
    })
  }

  async getAllProjects() {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).getAll()
      req.onsuccess = (e) => resolve(e.target.result || [])
      req.onerror = (e) => reject(e.target.error)
    })
  }

  /**
   * @param getProjectData  () => project snapshot
   * @param intervalMs      autosave period
   * @param watch           [[store, selector], …] — the PERSISTENT slices. A cheap
   *                        dirty flag flips only when one changes, so an idle or
   *                        selection-only session never builds/serializes the
   *                        (possibly multi-MB) project just to find nothing changed.
   */
  // ── Match replays ───────────────────────────────────────────────────────────
  // Kept in their own store so they never appear in the project list, and so a
  // replay can be deleted without touching anyone's saved work.

  async saveReplay(bundle) {
    if (!bundle?.id) return false
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(REPLAY_STORE, 'readwrite')
      tx.objectStore(REPLAY_STORE).put(bundle)
      tx.oncomplete = () => resolve(true)
      tx.onerror = (e) => reject(e.target.error)
    })
  }

  async getReplay(id) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const req = db.transaction(REPLAY_STORE, 'readonly').objectStore(REPLAY_STORE).get(id)
      req.onsuccess = (e) => resolve(e.target.result || null)
      req.onerror = (e) => reject(e.target.error)
    })
  }

  /** Newest first, WITHOUT the frames — a list should not load megabytes. */
  async listReplays(limit = 25) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const req = db.transaction(REPLAY_STORE, 'readonly').objectStore(REPLAY_STORE).getAll()
      req.onsuccess = (e) => {
        const all = (e.target.result || [])
          .map(({ frames, design, ...head }) => ({ ...head, frameCount: frames?.length || 0 }))
          .sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)))
        resolve(all.slice(0, limit))
      }
      req.onerror = (e) => reject(e.target.error)
    })
  }

  async deleteReplay(id) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(REPLAY_STORE, 'readwrite')
      tx.objectStore(REPLAY_STORE).delete(id)
      tx.oncomplete = () => resolve(true)
      tx.onerror = (e) => reject(e.target.error)
    })
  }

  enableAutoSave(getProjectData, intervalMs = 30000, watch = null) {
    this.disableAutoSave()
    this._dirty = true
    this._unwatch = (watch ?? []).map(([store, sel]) =>
      store.subscribe((st, prev) => { if (sel(st) !== sel(prev)) this._dirty = true }))
    const watching = !!(watch && watch.length)
    this._getProjectData = getProjectData
    this._watching = watching
    this._timer = setInterval(() => this.saveNow(), intervalMs)
  }

  /**
   * Run one autosave pass immediately, outside the interval. Used when the user
   * is about to lose the tab (reloading onto a new build) and the next periodic
   * save is up to 30 s away. Honours the same dirty-check, so a no-op session
   * still writes nothing.
   */
  async saveNow() {
    if (!this._getProjectData) return
    if (this._watching && !this._dirty) return
    const data = this._getProjectData()
    if (!data) return
    // Dirty-check: skip the write entirely when nothing changed since last save.
    const serial = this._serialize(data)
    this._dirty = false
    if (serial && serial === this._lastSaved) return
    this._emitStatus('saving')
    try { await this.saveProject(data); this._emitStatus('saved') }
    catch (e) { console.error(e); this._dirty = true; this._emitStatus('error') }
  }

  disableAutoSave() {
    if (this._timer) { clearInterval(this._timer); this._timer = null }
    this._getProjectData = null
    for (const u of this._unwatch ?? []) { try { u() } catch { /* ignore */ } }
    this._unwatch = []
  }
}

export const storageManager = new StorageManager()
