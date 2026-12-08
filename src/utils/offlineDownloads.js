import { AUDIO_DOWNLOAD_CACHE_NAME, filterAllowedAudioUrls } from '../config.js'

// Explicit offline downloads live in their own Cache Storage bucket. Each
// download stores its audio files once, plus a JSON manifest with the surah
// text and timing data so the surah opens offline. The manifest key is a
// synthetic URL that is never fetched; the Cache API only needs an http(s) key.
const MANIFEST_ORIGIN = 'https://quran-player.offline'

export function downloadManifestUrl(reciter, surah) {
  return `${MANIFEST_ORIGIN}/downloads/${encodeURIComponent(reciter)}/${surah}.json`
}

async function openDownloadCache() {
  if (typeof caches === 'undefined') {
    return null
  }
  try {
    return await caches.open(AUDIO_DOWNLOAD_CACHE_NAME)
  } catch {
    return null
  }
}

// Audio URLs a manifest owns, allowlisted.
export function manifestAudioUrls(manifest) {
  if (!manifest) {
    return []
  }
  const urls = manifest.playbackMode === 'full' ? [manifest.audioUrl] : manifest.audioUrls || []
  return filterAllowedAudioUrls(urls)
}

// Store one downloaded audio response. Returns false when the Cache API is
// unavailable so the caller can still consume the body.
export async function saveDownloadedAudio(url, response) {
  const cache = await openDownloadCache()
  if (!cache) {
    return false
  }
  await cache.put(url, response)
  return true
}

export async function saveDownloadManifest(reciter, surah, manifest) {
  const cache = await openDownloadCache()
  if (!cache) {
    return false
  }
  await cache.put(
    downloadManifestUrl(reciter, surah),
    new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } })
  )
  return true
}

export async function readDownloadManifest(reciter, surah) {
  const cache = await openDownloadCache()
  if (!cache) {
    return null
  }
  try {
    const res = await cache.match(downloadManifestUrl(reciter, surah))
    return res ? await res.json() : null
  } catch {
    return null
  }
}

// Delete audio files from the download cache (e.g. a cancelled download).
export async function deleteDownloadedAudio(urls) {
  const cache = urls.length ? await openDownloadCache() : null
  if (!cache) {
    return
  }
  try {
    for (const url of urls) {
      await cache.delete(url, { ignoreVary: true })
    }
  } catch {
    // Best-effort.
  }
}

// Delete a download's manifest and every audio file it lists.
export async function deleteDownload(reciter, surah) {
  const cache = await openDownloadCache()
  if (!cache) {
    return
  }
  try {
    const manifest = await readDownloadManifest(reciter, surah)
    for (const url of manifestAudioUrls(manifest)) {
      await cache.delete(url, { ignoreVary: true })
    }
    await cache.delete(downloadManifestUrl(reciter, surah))
  } catch {
    // Best-effort: private mode or a cache that disappeared mid-delete.
  }
}

// Whether a download's manifest and every audio file it lists are cached.
// Returns null when that cannot be checked (no Cache API, or a cache error),
// so callers never drop a download they could not verify.
export async function isDownloadComplete(reciter, surah) {
  const cache = await openDownloadCache()
  if (!cache) {
    return null
  }
  try {
    const res = await cache.match(downloadManifestUrl(reciter, surah))
    if (!res) {
      return false
    }
    const urls = manifestAudioUrls(await res.json())
    if (!urls.length) {
      return false
    }
    for (const url of urls) {
      if (!(await cache.match(url, { ignoreVary: true }))) {
        return false
      }
    }
    return true
  } catch {
    return null
  }
}

// Ask the browser not to evict our storage under pressure. Best-effort.
export async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist()
    }
  } catch {
    // ignore
  }
  return false
}
