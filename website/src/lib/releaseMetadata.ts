const RELEASE_ASSET_PATH = /^\/(dukesgamelab|majoraquarius3)\/chain-revival\/releases\/download\/(v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)\/[^/]+\.zip$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function getTaggedAsset(downloadUrl: string): { owner: string; tag: string } | null {
  try {
    const url = new URL(downloadUrl)
    if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash) return null
    const match = RELEASE_ASSET_PATH.exec(url.pathname)
    return match ? { owner: match[1], tag: match[2] } : null
  } catch {
    return null
  }
}

function asPublishedAt(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
    ? value : null
}

export function matchingPublishedAt(value: unknown, url: string, version: string): string | null {
  if (!url || !version || !isRecord(value) || value.downloadUrl !== url || value.version !== version) return null
  return asPublishedAt(value.publishedAt)
}

export function matchGitHubReleaseDate(value: unknown, tag: string, url: string): string | null {
  if (!isRecord(value) || value.draft !== false || value.tag_name !== tag || !Array.isArray(value.assets)) return null
  if (!value.assets.some(asset => isRecord(asset) && asset.browser_download_url === url)) return null
  return asPublishedAt(value.published_at)
}

export function formatReleaseDate(value: string | null): string {
  if (!asPublishedAt(value)) return '—'
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value!))
}
