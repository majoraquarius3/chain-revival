#!/bin/sh
# Shared version stamp for Windows and browser exports. Never modifies source outside the checkout.
set -eu
version=${1:?version required}
printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$'
file=scripts/core/build_config.gd
sed -i -E "s/^const VERSION := \".*\"/const VERSION := \"$version\"/" "$file"
grep -Fx "const VERSION := \"$version\"" "$file"
