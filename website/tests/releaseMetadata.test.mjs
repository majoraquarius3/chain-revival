import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatReleaseDate, getTaggedAsset, matchGitHubReleaseDate, matchingPublishedAt } from '../src/lib/releaseMetadata.ts'

const tag = 'v0.22.12-alpha'
const stamp = '0.22.12-alpha'
const url = `https://github.com/dukesgamelab/chain-revival/releases/download/${tag}/ChainRevival-${stamp}.zip`
const date = '2026-11-29T23:51:13Z'

test('reads the prerelease tag from the exact Windows download', () => {
  assert.deepEqual(getTaggedAsset(url), { owner: 'dukesgamelab', tag })
  assert.equal(getTaggedAsset(url.replace('github.com/', 'example.com/')), null)
  assert.equal(getTaggedAsset(url.replace('dukesgamelab', 'not-duke')), null)
})

test('uses published metadata only for the same version and download', () => {
  const settings = { version: stamp, downloadUrl: url, publishedAt: date }
  assert.equal(matchingPublishedAt(settings, url, stamp), date)
  assert.equal(matchingPublishedAt(settings, url + '2', stamp), null)
  assert.equal(matchingPublishedAt(settings, url, '0.22.13'), null)
  assert.equal(matchingPublishedAt({ ...settings, publishedAt: 'September 2026' }, url, stamp), null)
})

test('legacy exact-tag lookup requires the matching released asset', () => {
  const release = { tag_name: tag, draft: false, prerelease: true, published_at: date, assets: [{ browser_download_url: url }] }
  assert.equal(matchGitHubReleaseDate(release, tag, url), date)
  assert.equal(matchGitHubReleaseDate({ ...release, draft: true }, tag, url), null)
  assert.equal(matchGitHubReleaseDate(release, tag, url + '2'), null)
  assert.equal(formatReleaseDate(date), 'Nov 29, 2026')
  assert.equal(formatReleaseDate(null), '—')
})

test('resolves the beta release tag and metadata without borrowing an older release date', () => {
  const version = '0.22.14-beta'
  const betaTag = `v${version}`
  const betaUrl = `https://github.com/dukesgamelab/chain-revival/releases/download/${betaTag}/ChainRevival-${version}.zip`
  assert.deepEqual(getTaggedAsset(betaUrl), { owner: 'dukesgamelab', tag: betaTag })
  assert.equal(matchingPublishedAt({ version: stamp, downloadUrl: url, publishedAt: date }, betaUrl, version), null)
  const release = { tag_name: betaTag, draft: false, prerelease: true, published_at: date, assets: [{ browser_download_url: betaUrl }] }
  assert.equal(matchGitHubReleaseDate(release, betaTag, betaUrl), date)
})


test('accepts the fork’s release and verifies the exact asset', () => {
  const forkUrl = url.replace('/dukesgamelab/', '/majoraquarius3/')
  assert.deepEqual(getTaggedAsset(forkUrl), { owner: 'majoraquarius3', tag })
  assert.equal(getTaggedAsset(forkUrl + '?token=unexpected'), null)
  const published = { tag_name: tag, draft: false, published_at: date, assets: [{ browser_download_url: forkUrl }] }
  assert.equal(matchGitHubReleaseDate(published, tag, forkUrl), date)
  assert.equal(matchGitHubReleaseDate(published, tag, url), null)
})
