const DB_NAME = '3d-editor'
// Bumped to 2 to add the replays store. onupgradeneeded only CREATES what is
// missing, so an existing database keeps every saved project untouched.
const DB_VERSION = 2
const STORE = 'projects'
const REPLAY_STORE = 'replays'
// Which local project to reopen on the next page load. Without it every reload
// starts a fresh project (new uuid) and the autosaved work looks "gone".
const LAST_KEY = 'constructa.lastProjectId'
// Save this long after the last persistent change (and on tab hide/close), so a
// refresh shortly after an edit doesn't lose it to the 30 s interval.
const DEBOUNCE_MS = 1500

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
    // No fixed version: asking for 1 fails for good (VersionError) once the
    // database on this origin is newer.
    let db = await this._request()
    // A database without the table (an interrupted first run, another app on
    // this origin) never gets an upgrade event by itself — bump it to add one.
    if (!db.objectStoreNames.contains(STORE)) {
      const next = db.version + 1
      db.close()
      db = await this._request(next)
    }
    // The browser can drop the connection (site data cleared, another tab
    // upgrading). Forget it so the next save opens a fresh one.
    const forget = () => { if (this.db === db) this.db = null }
    db.onclose = forget
    db.onversionchange = () => { db.close(); forget() }
    this.db = db
    return db
  }

  _request(version) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, version)
      req.onupgradeneeded = (e) => {
        const db = e.target.result
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'projectId' })
        }
        if (!db.objectStoreNames.contains(REPLAY_STORE)) {
          db.createObjectStore(REPLAY_STORE, { keyPath: 'id' })
        }
      }
      req.onsuccess = (e) => resolve(e.target.result)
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
      tx.oncomplete = () => {
        this._lastSaved = this._serialize(data)
        try { localStorage.setItem(LAST_KEY, data.projectId) } catch { /* storage blocked */ }
        resolve(data.projectId)
      }
      // A full disk / quota aborts the transaction, sometimes with no error event.
      tx.onabort = () => reject(tx.error ?? new Error('save was aborted'))
    })
  }

  // Stable fingerprint of a project (created/modified change every snapshot, so
  // they're excluded — otherwise every autosave would look "changed").
  _serialize(data) {
    try { return JSON.stringify({ ...data, created: undefined, modified: undefined }) } catch { return null }
  }

  // Broadcast autosave status so the header indicator can reflect it.
  _emitStatus(state, message) {
    try { window.dispatchEvent(new CustomEvent('constructa:autosave', { detail: { state, message, at: Date.now() } })) } catch { /* SSR/no-window */ }
  }

  async loadProject(id) {
    const db = await this._open()
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(id)
      req.onsuccess = (e) => resolve(e.target.result)
      req.onerror = (e) => reject(e.target.error)
    })
  }

  /** The project autosaved most recently in this browser, or null. */
  async loadLastProject() {
    let id = null
    try { id = localStorage.getItem(LAST_KEY) } catch { /* storage blocked */ }
    if (!id) return null
    const data = await this.loadProject(id).catch(() => null)
    return data?.objects?.length ? data : null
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
    const watching = !!(watch && watch.length)

    const save = async () => {
      if (watching && !this._dirty) return
      const data = getProjectData()
      if (!data) return
      // Never autosave the blank scene a page load starts with: it would become
      // the "last project" and hide the real one before it is restored.
      if (!data.objects?.length && this._lastSaved == null) { this._dirty = false; this._emitStatus('saved'); return }
      // Dirty-check: skip the write entirely when nothing changed since last save.
      const serial = this._serialize(data)
      this._dirty = false
      if (serial && serial === this._lastSaved) { this._emitStatus('saved'); return }   // ends the header's "changed" blink
      this._emitStatus('saving')
      try { await this.saveProject(data); this._emitStatus('saved') }
      catch (e) { console.error(e); this._dirty = true; this._emitStatus('error', `${e?.name}: ${e?.message}`) }
    }
    this._flush = () => { clearTimeout(this._debounce); this._debounce = null; return save() }

    this._unwatch = (watch ?? []).map(([store, sel]) =>
      store.subscribe((st, prev) => {
        if (sel(st) === sel(prev)) return
        this._dirty = true
        this._emitStatus('dirty')   // the header's save icon blinks until the write lands
        clearTimeout(this._debounce)
        this._debounce = setTimeout(this._flush, DEBOUNCE_MS)
      }))
    this._timer = setInterval(save, intervalMs)

    // Last chance before a refresh/close/tab switch. IndexedDB writes started
    // here normally complete; the debounce above covers the rest.
    this._onHide = () => { if (document.visibilityState === 'hidden') this._flush() }
    this._onPageHide = () => this._flush()
    document.addEventListener('visibilitychange', this._onHide)
    window.addEventListener('pagehide', this._onPageHide)
  }

  /** Save now if anything changed (e.g. right after restoring a project). */
  flush() { return this._flush ? this._flush() : Promise.resolve() }
  /** Save now, before the tab is reloaded onto a new build (StaleBuildNotice). */
  saveNow() { return this.flush() }

  disableAutoSave() {
    if (this._timer) { clearInterval(this._timer); this._timer = null }
    clearTimeout(this._debounce); this._debounce = null
    if (this._onHide) document.removeEventListener('visibilitychange', this._onHide)
    if (this._onPageHide) window.removeEventListener('pagehide', this._onPageHide)
    this._onHide = this._onPageHide = this._flush = null
    for (const u of this._unwatch ?? []) { try { u() } catch { /* ignore */ } }
    this._unwatch = []
  }
}

export const storageManager = new StorageManager()
