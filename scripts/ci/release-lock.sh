#!/usr/bin/env bash
# ONC-96: acquire an absent publisher lock or release exactly the owner created by this run.
# Call only after the release safety hold is lifted and the operational prerequisites are verified.
set -euo pipefail

ref='refs/heads/onc-release-lock'
target='https://forgejo.home.msc.wtf/keineantwort.de/nextcloud-collectives.git'
mode="${1:-}"

case "$mode" in
  acquire)
    [ "$#" -eq 1 ] || exit 1
    tree=$(git mktree </dev/null)
    [[ "$tree" =~ ^[0-9a-f]{40}$ ]] || exit 1
    nonce=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
    owner=$(printf 'ONC-96 release lock %s\n' "$nonce" | git -c user.name='Release workflow' -c user.email='release@users.noreply.home.msc.wtf' commit-tree "$tree")
    [[ "$owner" =~ ^[0-9a-f]{40}$ ]] || exit 1
    output=$(git -c push.followTags=false push --porcelain --force-with-lease="$ref:" "$target" "$owner:$ref") || { echo 'Lock acquisition failed or is ambiguous; investigate before retrying.' >&2; exit 1; }
    printf '%s\n' "$output" | awk -F '\t' -v ref="$ref" '$1 ~ /^[ *+!=\-]$/ { count++; if ($1 == "*" && $2 ~ (":" ref "$") && $3 == "[new branch]") ok++ } END { exit !(count == 1 && ok == 1) }' || { echo 'Lock acquisition was not confirmed; investigate before retrying.' >&2; exit 1; }
    printf '%s\n' "$owner"
    ;;
  release)
    [ "$#" -eq 2 ] || exit 1
    owner="$2"
    [[ "$owner" =~ ^[0-9a-f]{40}$ ]] || exit 1
    output=$(git -c push.followTags=false push --porcelain --force-with-lease="$ref:$owner" "$target" ":$ref") || { echo 'Lock release failed or is ambiguous; investigate before retrying.' >&2; exit 1; }
    printf '%s\n' "$output" | awk -F '\t' -v ref="$ref" '$1 ~ /^[ *+!=\-]$/ { count++; if ($1 == "-" && $2 == ":" ref && $3 == "[deleted]") ok++ } END { exit !(count == 1 && ok == 1) }' || { echo 'Lock release was not confirmed; investigate before retrying.' >&2; exit 1; }
    ;;
  *) echo 'Usage: release-lock.sh acquire | release <owner>' >&2; exit 1 ;;
esac
