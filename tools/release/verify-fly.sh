#!/bin/sh
# Verify a locally built image without any production credentials, or the actual public release.
set -eu
base=${1:?URL required}
version=${2:?version required}
sha=${3:?SHA required}
check_id="$(date +%s)-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-0}"
for attempt in $(seq 1 30); do
  if marker=$(curl -fsS --max-time 5 -H 'Cache-Control: no-cache' "$base/release-info.json?sha=$sha&check=$check_id-$attempt") && \
    printf '%s' "$marker" | jq -e --arg version "$version" --arg sha "$sha" '.version == $version and .sha == $sha' >/dev/null && \
    curl -fsS --max-time 5 "$base/api/browser-game" | jq -e '.ready == true' >/dev/null && \
    curl -fsSI --max-time 5 "$base/game/" | grep -i '^content-type: text/html' >/dev/null; then
    echo "Verified Fly browser release $version @ $sha"
    exit 0
  fi
  sleep 2
done
echo '::error::Fly release identification or browser readiness failed'
exit 1
