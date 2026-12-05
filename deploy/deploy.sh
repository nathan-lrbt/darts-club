#!/usr/bin/env bash
# Deploys one admin image to one environment, with automatic rollback (task 1b.5).
#
#   sudo /opt/dartclub/bin/deploy.sh <staging|production> <git-sha>
#
# 1. pulls <image repository>:<sha>
# 2. starts it with `docker compose up --wait` (the image's healthcheck on /api/health)
# 3. checks that the running app reports that version
# 4. otherwise starts the previous version again and fails
#
# Called by pull-deploy.sh (staging timer) or deploy-ssh (production, from GitHub Actions).
# Installed by install-files.sh; CI can never change it.
set -euo pipefail

ROOT_DIR="${DARTCLUB_ROOT:-/opt/dartclub}"
# Optional root-owned overrides: IMAGE_REPO, WAIT_TIMEOUT.
if [[ -f $ROOT_DIR/deploy.conf ]]; then
  # shellcheck source=/dev/null
  . "$ROOT_DIR/deploy.conf"
fi
IMAGE_REPO="${IMAGE_REPO:-ghcr.io/nathan-lrbt/darts-club-admin}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-180}"

log() { printf '[deploy] %s\n' "$*"; }
die() {
  printf '[deploy] error: %s\n' "$*" >&2
  exit 1
}

[[ $# -eq 2 ]] || die "usage: deploy.sh <staging|production> <git-sha>"
ENVIRONMENT=$1
SHA=$2
[[ $ENVIRONMENT == staging || $ENVIRONMENT == production ]] || die "unknown environment: $ENVIRONMENT"
[[ $SHA =~ ^[0-9a-f]{40}$ ]] || die "the version must be a full 40-character git SHA"

ENV_DIR="$ROOT_DIR/$ENVIRONMENT"
# Read by compose.yaml (env_file) as well as by --env-file.
export ENV_FILE="$ENV_DIR/.env"
PROJECT="dartclub-$ENVIRONMENT"
[[ -s $ENV_FILE ]] || die "$ENV_FILE is missing or empty (docs/ops/vps.md, section 5)"
[[ -f $ROOT_DIR/compose.yaml ]] || die "$ROOT_DIR/compose.yaml is missing (run install-files.sh)"

# One deploy at a time on this server.
exec 9>"$ROOT_DIR/.deploy.lock"
flock -w 600 9 || die "another deploy is still running"

app() { # sha, compose arguments...
  local sha=$1
  shift
  ADMIN_IMAGE="$IMAGE_REPO:$sha" APP_VERSION="$sha" \
    docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$ROOT_DIR/compose.yaml" "$@"
}

start() { # sha: healthy and reporting that version
  local sha=$1 reported
  app "$sha" up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT" || return 1
  reported=$(app "$sha" exec -T admin node -e \
    "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(b=>console.log(b.version))") ||
    return 1
  [[ $reported == "$sha" ]] || {
    log "the app reports version '$reported', expected $sha"
    return 1
  }
}

current=""
[[ -f $ENV_DIR/current ]] && current=$(<"$ENV_DIR/current")

log "$ENVIRONMENT: ${current:-none} -> $SHA"
# A local image is enough when the registry cannot be reached (or for the rollback test).
docker pull -q "$IMAGE_REPO:$SHA" >/dev/null 2>&1 ||
  docker image inspect "$IMAGE_REPO:$SHA" >/dev/null 2>&1 ||
  die "image $IMAGE_REPO:$SHA not found"

if start "$SHA"; then
  if [[ -n $current && $current != "$SHA" ]]; then
    printf '%s\n' "$current" >"$ENV_DIR/previous"
  fi
  printf '%s\n' "$SHA" >"$ENV_DIR/current"
  # Old admin images only, keeping the current and previous versions (and the tracked
  # tag); any version can be pulled again from the registry.
  previous=$(cat "$ENV_DIR/previous" 2>/dev/null || true)
  docker image ls --filter "reference=$IMAGE_REPO" --format '{{.Tag}}' |
    while read -r tag; do
      case $tag in "$SHA" | "$previous" | main | '<none>') continue ;; esac
      docker image rm "$IMAGE_REPO:$tag" >/dev/null 2>&1 || true
    done
  log "$ENVIRONMENT is healthy on $SHA"
  exit 0
fi

log "$SHA did not become healthy; recent logs:"
app "$SHA" logs --no-color --tail 30 admin 2>&1 || true
if [[ -n $current && $current != "$SHA" ]]; then
  log "rolling back to $current"
  docker pull -q "$IMAGE_REPO:$current" >/dev/null || true
  if start "$current"; then
    die "deploy of $SHA failed; rolled back to $current"
  fi
  die "deploy of $SHA failed and the rollback to $current failed too"
fi
die "deploy of $SHA failed and there is no previous version to roll back to"
