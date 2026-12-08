import { create } from 'zustand'
import { v4 as uuidv4 } from 'uuid'

const STORAGE_KEY = '3d_editor_saved_assets'

function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') }
  catch { return [] }
}

function persist(assets) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(assets)); return true }
  catch (e) { console.warn('AssetStore: localStorage full', e); return false }
}

export const useAssetStore = create((set, get) => ({
  assets: load(),

  // Returns false when the browser had no room to keep it (big imported files).
  saveAsset: (obj, extra = {}) => {
    const asset = { ...JSON.parse(JSON.stringify(obj)), ...extra, _savedId: uuidv4() }
    const updated = [...get().assets, asset]
    if (!persist(updated)) return false
    set({ assets: updated })
    return true
  },

  deleteAsset: (savedId) => {
    const updated = get().assets.filter(a => a._savedId !== savedId)
    persist(updated)
    set({ assets: updated })
  },
}))
