#!/bin/sh
set -eu
version=${1:?version required}
sha=${2:?sha required}
python3 tools/release/publish.py validate --version "$version" --sha "$sha"
mkdir -p website/public
jq -n --arg version "$version" --arg sha "$sha" '{version:$version,sha:$sha}' > website/public/release-info.json
