#!/usr/bin/env bash
set -euo pipefail

component="$1"
source_dir="$2"
restore_release="${3:-}"
release="${restore_release:-$GITHUB_SHA}"

case "$component" in
  game) prefix=play ;;
  portal|rules) prefix="$component" ;;
  *) exit 2 ;;
esac
[[ "$release" =~ ^[0-9a-f]{40}$ ]]

config=$(aws ssm get-parameter --name /mahjong/phase4/deployment --query Parameter.Value --output text)
site_bucket=$(jq -er .site_bucket <<<"$config")
release_bucket=$(jq -er .release_bucket <<<"$config")
distribution=$(jq -er .distribution_id <<<"$config")
workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT
release_uri="s3://$release_bucket/releases/$component/$release/site.tar.gz"

if [[ -n "$restore_release" ]]; then
  mkdir "$workspace/site"
  aws s3 cp "$release_uri" "$workspace/site.tar.gz" --only-show-errors
  tar -xzf "$workspace/site.tar.gz" -C "$workspace/site"
  source_dir="$workspace/site"
else
  tar -czf "$workspace/site.tar.gz" -C "$source_dir" .
  aws s3 cp "$workspace/site.tar.gz" "$release_uri" --only-show-errors
fi

# Publish entry points after their assets. Preserve older assets for open tabs.
destination="s3://$site_bucket/$prefix/"
aws s3 cp "$source_dir" "$destination" --recursive --exclude '*.html' --only-show-errors
aws s3 cp "$source_dir" "$destination" --recursive --exclude '*' --include '*.html' \
  --cache-control 'no-cache' --only-show-errors

case "$component" in
  portal) paths=("/" "/portal/*" "/r/*") ;;
  game) paths=("/play/*" "/r/*") ;;
  rules) paths=("/rules*") ;;
esac
invalidation=$(aws cloudfront create-invalidation --distribution-id "$distribution" --paths "${paths[@]}" --query 'Invalidation.Id' --output text)
aws cloudfront wait invalidation-completed --distribution-id "$distribution" --id "$invalidation"
