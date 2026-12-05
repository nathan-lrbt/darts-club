#!/usr/bin/env bash
# Installs the deploy scripts and Compose files from this folder into /opt/dartclub
# (root-owned). Run after bootstrap.sh, and again after any change to deploy/:
#
#   sudo ./install-files.sh staging      # homelab VM: also enables the pull-deploy timer
#   sudo ./install-files.sh production   # VPS: deployed by GitHub Actions through deploy-ssh
#
# CI can never change these files: the production key may only run deploy-ssh.
set -euo pipefail

[[ $EUID -eq 0 ]] || {
  echo "error: run as root (sudo)" >&2
  exit 1
}
ENVIRONMENT="${1:-}"
[[ $ENVIRONMENT == staging || $ENVIRONMENT == production ]] || {
  echo "usage: install-files.sh <staging|production>" >&2
  exit 2
}
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR="${DARTCLUB_ROOT:-/opt/dartclub}"

install -d -m 755 -o root -g root "$ROOT_DIR" "$ROOT_DIR/bin"
install -m 755 -o root -g root "$SRC/deploy.sh" "$SRC/pull-deploy.sh" "$SRC/deploy-ssh" "$ROOT_DIR/bin/"
install -m 644 -o root -g root "$SRC/compose.yaml" "$SRC/Caddyfile" "$ROOT_DIR/"
echo "Installed the deploy files in $ROOT_DIR."

if [[ $ENVIRONMENT == staging ]]; then
  install -m 644 -o root -g root "$SRC"/systemd/dartclub-pull-deploy@.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now dartclub-pull-deploy@staging.timer
  echo "Pull deploys enabled: systemctl list-timers 'dartclub-pull-deploy@*'"
fi

# A running Caddy reads the Caddyfile only at start (its admin API is off).
if [[ -n $(docker ps -q --filter "label=com.docker.compose.project=dartclub-$ENVIRONMENT" \
  --filter "label=com.docker.compose.service=caddy") ]]; then
  docker restart "$(docker ps -q --filter "label=com.docker.compose.project=dartclub-$ENVIRONMENT" \
    --filter "label=com.docker.compose.service=caddy")" >/dev/null
  echo "Restarted Caddy to load the Caddyfile."
fi
