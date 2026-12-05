#!/usr/bin/env bash
# Staging pull deploy (design decision 25, task 1b.5): run every 5 minutes by
# dartclub-pull-deploy.timer. Deploys the newest `main` image when it changed.
#
#   sudo /opt/dartclub/bin/pull-deploy.sh [environment]   (default: staging)
#
# The image records its commit in APP_VERSION. A version that failed its healthcheck is
# remembered and not retried until a newer one is published, so a broken image does not
# restart the app every 5 minutes.
set -euo pipefail

ROOT_DIR="${DARTCLUB_ROOT:-/opt/dartclub}"
if [[ -f $ROOT_DIR/deploy.conf ]]; then
  # shellcheck source=/dev/null
  . "$ROOT_DIR/deploy.conf"
fi
IMAGE_REPO="${IMAGE_REPO:-ghcr.io/nathan-lrbt/darts-club-admin}"
TRACK_TAG="${TRACK_TAG:-main}"
ENVIRONMENT="${1:-staging}"
ENV_DIR="$ROOT_DIR/$ENVIRONMENT"

log() { printf '[pull-deploy] %s\n' "$*"; }

docker pull -q "$IMAGE_REPO:$TRACK_TAG" >/dev/null
sha=$(docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$IMAGE_REPO:$TRACK_TAG" |
  sed -n 's/^APP_VERSION=//p')
if [[ ! $sha =~ ^[0-9a-f]{40}$ ]]; then
  log "the $TRACK_TAG image has no usable APP_VERSION ('$sha'); nothing deployed"
  exit 1
fi

current=""
failed=""
[[ -f $ENV_DIR/current ]] && current=$(<"$ENV_DIR/current")
[[ -f $ENV_DIR/failed ]] && failed=$(<"$ENV_DIR/failed")
if [[ $sha == "$current" ]]; then
  exit 0 # up to date: stay quiet in the journal
fi
if [[ $sha == "$failed" ]]; then
  log "$sha failed before; waiting for a newer image"
  exit 0
fi

log "new $TRACK_TAG image: $sha"
if "$(dirname "${BASH_SOURCE[0]}")/deploy.sh" "$ENVIRONMENT" "$sha"; then
  rm -f "$ENV_DIR/failed"
else
  printf '%s\n' "$sha" >"$ENV_DIR/failed"
  exit 1
fi
