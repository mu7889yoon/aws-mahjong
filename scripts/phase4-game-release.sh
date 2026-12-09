#!/usr/bin/env bash
set -euo pipefail

restore_previous="${1:-false}"
config=$(aws ssm get-parameter --name /mahjong/phase4/deployment --query Parameter.Value --output text)
release_bucket=$(jq -er .release_bucket <<<"$config")
release_parameter=$(jq -er .release_parameter <<<"$config")
controller_function=$(jq -er .controller_function <<<"$config")
image_name=$(jq -er .microvm_image_name <<<"$config")
image_arn=$(jq -er .microvm_image_arn <<<"$config")
manifest=$(aws ssm get-parameter --name "$release_parameter" --query Parameter.Value --output text)

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [[ "$restore_previous" == true ]]; then
  release=$(jq -ec '.previous // error("No previous game release")' <<<"$manifest")
  release_sha=$(jq -er .sha <<<"$release")
  image_version=$(jq -er .imageVersion <<<"$release")
  controller_version=$(jq -er .controllerVersionId <<<"$release")
else
  release_sha="$GITHUB_SHA"
  release_prefix="releases/game/$release_sha"
  aws s3 cp game/phase4/image.zip "s3://$release_bucket/$release_prefix/image.zip" --only-show-errors
  controller_version=$(aws s3api put-object --bucket "$release_bucket" --key "$release_prefix/rooms.zip" \
    --body game/phase4/rooms.zip --query VersionId --output text)
  [[ -n "$controller_version" && "$controller_version" != None && "$controller_version" != null ]]

  base=$(jq -er .microvm_base_image_arn <<<"$config")
  build_role=$(jq -er .microvm_build_role_arn <<<"$config")
  log_group=$(jq -er .microvm_build_log_group <<<"$config")
  region=$(jq -er .region <<<"$config")
  jq -n \
    --arg uri "s3://$release_bucket/$release_prefix/image.zip" \
    --arg base "$base" --arg role "$build_role" --arg log "$log_group" \
    --arg connector "arn:aws:lambda:$region:aws:network-connector:aws-network-connector:INTERNET_EGRESS" \
    --arg request "phase4-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" \
    '{baseImageArn:$base, buildRoleArn:$role, codeArtifact:{uri:$uri}, clientToken:$request,
      logging:{cloudWatch:{logGroup:$log}}, egressNetworkConnectors:[$connector],
      cpuConfigurations:[{architecture:"ARM_64"}], resources:[{minimumMemoryInMiB:512}],
      hooks:{port:9000, microvmImageHooks:{ready:"ENABLED", readyTimeoutInSeconds:60},
        microvmHooks:{run:"ENABLED", runTimeoutInSeconds:20}}}' > "$work/image.json"

  if aws lambda-microvms get-microvm-image --image-identifier "$image_arn" > /dev/null 2> "$work/image-error"; then
    jq --arg image "$image_arn" '. + {imageIdentifier:$image}' "$work/image.json" > "$work/request.json"
    aws lambda-microvms update-microvm-image --cli-input-json "file://$work/request.json" > "$work/result.json"
  elif [[ $(< "$work/image-error") == *ResourceNotFoundException* ]]; then
    jq --arg image "$image_name" \
      '. + {name:$image,tags:{Project:"aws-mahjong",Environment:"phase4-validation"}}' \
      "$work/image.json" > "$work/request.json"
    aws lambda-microvms create-microvm-image --cli-input-json "file://$work/request.json" > "$work/result.json"
  else
    cat "$work/image-error" >&2
    exit 1
  fi
  image_version=$(jq -er '.imageVersion | select(test("^[0-9]+\\.[0-9]+$"))' "$work/result.json")
  release=$(jq -nc --arg sha "$release_sha" --arg image "$image_version" --arg controller "$controller_version" \
    '{sha:$sha,imageVersion:$image,controllerVersionId:$controller}')
fi

for attempt in {1..60}; do
  aws lambda-microvms get-microvm-image-version --image-identifier "$image_arn" \
    --image-version "$image_version" > "$work/status.json"
  state=$(jq -er .state "$work/status.json")
  case "$state" in
    SUCCESSFUL) break ;;
    PENDING|IN_PROGRESS) sleep 10 ;;
    *) jq '{state,stateReason}' "$work/status.json" >&2; exit 1 ;;
  esac
done
[[ "$state" = SUCCESSFUL ]]
[[ "$(jq -er .status "$work/status.json")" = ACTIVE ]]

if aws lambda get-function-configuration --function-name "$controller_function" > /dev/null 2> "$work/controller-error"; then
  aws lambda update-function-code --function-name "$controller_function" --s3-bucket "$release_bucket" \
    --s3-key "releases/game/$release_sha/rooms.zip" --s3-object-version "$controller_version" > /dev/null
  aws lambda wait function-updated-v2 --function-name "$controller_function"
elif [[ $(< "$work/controller-error") == *ResourceNotFoundException* ]]; then
  jq -nc --arg key "releases/game/$release_sha/rooms.zip" --arg version "$controller_version" \
    '{controller_artifact:{key:$key,version_id:$version}}' > controller-artifact.auto.tfvars.json
  printf 'The room controller needs its initial Terraform apply. See the controller-artifact output.\n' >> "$GITHUB_STEP_SUMMARY"
else
  cat "$work/controller-error" >&2
  exit 1
fi

if [[ "$restore_previous" == true ]]; then
  bash scripts/phase4-static-release.sh game unused "$release_sha"
else
  bash scripts/phase4-static-release.sh game game/.build/web/dist
fi

next_manifest=$(jq -nc --argjson release "$release" --argjson previous "$(jq -c .current <<<"$manifest")" \
  '{current:$release,previous:$previous}')
aws ssm put-parameter --name "$release_parameter" --type String --value "$next_manifest" --overwrite > /dev/null
jq . <<<"$next_manifest"
