#!/usr/bin/env python3
"""Release preflight/promotion for the combined action. No credentials printed."""
import argparse
import json
import os
import re
import subprocess
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

REPO = 'majoraquarius3/chain-revival'
SUPABASE = 'https://tnyaqreedvdmyworvqbw.supabase.co'
VERSION = re.compile(r'^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$')
SHA = re.compile(r'^[0-9a-f]{40}$')


def version_key(value):
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError('Invalid version; use e.g. 0.22.16-beta')
    core, _, pre = value.partition('-')
    # Match Godot updater precedence: numeric identifiers precede text, stable > prerelease.
    return tuple(map(int, core.split('.'))), not bool(pre), tuple(
        (0, int(part)) if part.isdigit() else (1, part) for part in pre.split('.') if part)


def validate(version, sha):
    version_key(version)
    if not SHA.fullmatch(sha):
        raise ValueError('Invalid source commit SHA')


def request(url, headers, *, body=None, missing_ok=False):
    req = urllib.request.Request(url, headers=headers, data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as err:
        if missing_ok and err.code == 404:
            return None
        raise RuntimeError(f'Release API request failed (HTTP {err.code})') from None


def github(path, missing_ok=False):
    return request(f'https://api.github.com/repos/{REPO}/{path}', {
        'Authorization': 'Bearer ' + os.environ['GH_TOKEN'], 'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'}, missing_ok=missing_ok)


def site_settings(body=None):
    key = os.environ['SUPABASE_SERVICE_ROLE_KEY']
    suffix = '?select=key,value&key=in.(game_version,download_url,game_release)' if body is None else '?on_conflict=key'
    rows = request(SUPABASE + '/rest/v1/site_settings' + suffix, {
        'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=representation'}, body=body)
    return {row['key']: row['value'] for row in rows}


def release_metadata(version, sha):
    tag = 'v' + version
    ref = github('git/ref/tags/' + tag, missing_ok=True)
    if ref:
        obj = ref.get('object', {})
        # Current releases use lightweight tags. Never repoint an existing tag.
        if obj.get('type') != 'commit' or obj.get('sha') != sha:
            raise RuntimeError('Release tag already exists for a different or unsupported commit')
    release = github('releases/tags/' + tag, missing_ok=True)
    if release and (not ref or release.get('tag_name') != tag or release.get('draft') or not release.get('prerelease')):
        raise RuntimeError('Existing release is not a matching published prerelease')
    return release


def release_asset(version, release):
    name = f'ChainRevival-{version}.zip'
    assets = [a for a in (release or {}).get('assets', []) if a.get('name') == name]
    if not assets:
        return None
    if len(assets) != 1 or assets[0].get('state') != 'uploaded' or assets[0].get('size', 0) <= 0:
        raise RuntimeError('Existing release asset is incomplete; investigate rather than overwriting')
    expected = f'https://github.com/{REPO}/releases/download/v{version}/{name}'
    if assets[0].get('browser_download_url') != expected:
        raise RuntimeError('Unexpected release asset URL')
    return assets[0]


def check_feed(version, release):
    current = site_settings()
    old = current.get('game_version')
    if version_key(old) > version_key(version):
        raise RuntimeError('A newer Windows version is already live; refusing to downgrade')
    if version_key(old) == version_key(version):
        asset = release_asset(version, release)
        if old != version or not asset or current.get('download_url') != asset['browser_download_url']:
            raise RuntimeError('Version already advertised with a different release; choose a newer version')
    return current


def preflight(version, sha):
    if os.environ.get('GITHUB_REPOSITORY') != REPO or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        raise RuntimeError('Production release is restricted to main in Major’s repository')
    for name in ('GH_TOKEN', 'SUPABASE_SERVICE_ROLE_KEY'):
        if not os.environ.get(name):
            raise RuntimeError(f'Missing {name} for release')
    release = release_metadata(version, sha)
    check_feed(version, release)
    if release_asset(version, release):
        verify_published_asset(version, sha, release)
    return release


def verify_zip(path, version, sha):
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise RuntimeError('Windows zip integrity check failed')
        expected = {'version': version, 'sha': sha}
        if json.loads(archive.read('release-info.json')) != expected:
            raise RuntimeError('Windows zip manifest does not match this release')
        for name, prefix in [('ChainRevival.exe', b'MZ'), ('ChainRevival.pck', b'GDPC')]:
            if archive.getinfo(name).file_size < 4:
                raise RuntimeError(f'Windows zip is missing {name}')
            with archive.open(name) as stream:
                if stream.read(len(prefix)) != prefix:
                    raise RuntimeError(f'Windows zip has an invalid {name}')


def gh(*args):
    subprocess.run(['gh', *args, '--repo', REPO], check=True)


def verify_published_asset(version, sha, release):
    asset = release_asset(version, release)
    if not asset:
        raise RuntimeError('Windows asset was not confirmed')
    with tempfile.TemporaryDirectory() as directory:
        gh('release', 'download', 'v' + version, '--pattern', asset['name'], '--dir', directory)
        verify_zip(Path(directory) / asset['name'], version, sha)
    return asset


def promote(version, sha, archive):
    release = preflight(version, sha)
    verify_zip(archive, version, sha)
    tag = 'v' + version
    if not release:
        gh('release', 'create', tag, '--target', sha, '--title', f'Chain Revival {tag}', '--prerelease', '--generate-notes')
        release = release_metadata(version, sha)
    asset = release_asset(version, release)
    if not asset:
        gh('release', 'upload', tag, str(archive))  # Deliberately no --clobber.
        release = release_metadata(version, sha)
        asset = release_asset(version, release)
    # Verify what players can download, including on a retry after a partial publication.
    asset = verify_published_asset(version, sha, release)
    current = check_feed(version, release)
    date = release.get('published_at')
    if not isinstance(date, str) or not date:
        raise RuntimeError('Release is not published')
    url = asset['browser_download_url']
    values = {'game_version': version, 'download_url': url,
              'game_release': {'version': version, 'downloadUrl': url, 'publishedAt': date}}
    if all(current.get(k) == v for k, v in values.items()):
        print('Already published this exact release; no feed change needed')
        return
    rows = [{'key': k, 'value': v, 'updated_at': date} for k, v in values.items()]
    result = site_settings(rows)
    if any(result.get(k) != v for k, v in values.items()):
        raise RuntimeError('Supabase returned unexpected release settings')
    verified = site_settings()
    if any(verified.get(k) != v for k, v in values.items()):
        raise RuntimeError('Live release settings did not match after update')
    print(f'Published Windows {version} and verified update feed')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['validate', 'preflight', 'publish', 'verify-zip'])
    parser.add_argument('--version', required=True)
    parser.add_argument('--sha', required=True)
    parser.add_argument('--archive', type=Path)
    args = parser.parse_args()
    try:
        validate(args.version, args.sha)
        if args.mode == 'preflight':
            preflight(args.version, args.sha)
        elif args.mode in ('publish', 'verify-zip'):
            if args.archive is None or args.archive.name != f'ChainRevival-{args.version}.zip':
                raise ValueError('Missing or mismatched Windows archive')
            (promote if args.mode == 'publish' else lambda v, s, a: verify_zip(a, v, s))(args.version, args.sha, args.archive)
        print(f'{args.mode} passed: {args.version} @ {args.sha[:12]}')
    except (ValueError, RuntimeError, KeyError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        # Do not emit request objects or secret-bearing response contents.
        print(f'::error::{exc}' if isinstance(exc, (ValueError, RuntimeError)) else f'::error::Release check failed ({type(exc).__name__})')
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
