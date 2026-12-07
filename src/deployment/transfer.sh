#!/usr/bin/env bash
set -euo pipefail

source_dir=${1:?Specify the reviewed bundle directory}
destination=${2:?Specify user@host:/absolute/staging/path}
base=${3:?Specify the accepted base manifest}
approval=${4:?Specify the owner-approved payload digest}
if [[ ! "$destination" =~ ^[a-zA-Z0-9_-]+@[a-zA-Z0-9.-]+:/[a-zA-Z0-9_./-]+$ || "$destination" == *..* ]]; then
    echo 'Invalid SSH staging destination' >&2
    exit 1
fi
list=$(mktemp)
trap 'rm -f -- "$list"' EXIT
node "$(dirname "${BASH_SOURCE[0]}")/cli.js" transfer-list --staging "$source_dir" --base "$base" --approve "$approval" > "$list"
rsync -rt --files-from="$list" --checksum --partial-dir=.rsync-partial --no-whole-file \
    -e 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' -- "$source_dir/" "$destination/"
