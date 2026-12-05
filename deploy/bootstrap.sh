#!/usr/bin/env bash
# Hardens a fresh Debian 13 server for the back-office (design decision 25, task 1b.3):
# the staging VM on the homelab or the production VPS. Safe to run again.
#
# Run as root (or with sudo) from a copy of the repository's deploy/ folder. Settings go
# AFTER sudo (sudo drops variables set before it):
#
#   sudo ADMIN_USER=<you> ADMIN_SSH_KEY="$(cat ~/.ssh/id_ed25519.pub)" \
#     SSH_ALLOW_FROM=192.168.1.0/24 ./bootstrap.sh
#
# The settings are remembered in /etc/dartclub/bootstrap.conf (root-only): later runs reuse
# them, so `sudo ./bootstrap.sh` alone re-applies the same configuration. A setting given on
# the command line replaces the remembered one; give "none" to clear one
# (e.g. HTTP_ALLOW_FROM=none). Keys are not remembered: they are already installed.
#
# Settings (environment variables):
#   ADMIN_USER      your user: SSH key, sudo with a password (required)
#   ADMIN_SSH_KEY   your public key (required on the first run)
#   SSH_ALLOW_FROM  network allowed to reach SSH, e.g. the home LAN; empty = anywhere (VPS)
#   HTTP_ALLOW_FROM address of a reverse proxy in front of this server (the homelab's
#                   Nginx Proxy Manager): only it may reach port 80, and 443 stays closed
#                   because the proxy handles HTTPS; empty = 80 and 443 open to everyone (VPS)
#   DEPLOY_SSH_KEY  public key of the production deploy job; creates the "deploy" user,
#                   limited to the deploy script (servers deployed by push only)
#   REBOOT_TIME     reboot window for security updates (default 04:30, Europe/Zurich)
#   SKIP_SSH=1      leave sshd untouched (container tests)
#
# docs/ops/vps.md has the full procedure and the checks to run afterwards.
set -euo pipefail

DEPLOY_USER=deploy
ROOT_DIR=/opt/dartclub
ENVIRONMENTS=(staging production)
CONF_DIR=/etc/dartclub
CONF_FILE=$CONF_DIR/bootstrap.conf
REMEMBERED=(ADMIN_USER SSH_ALLOW_FROM HTTP_ALLOW_FROM REBOOT_TIME)

log() { printf '\n==> %s\n' "$*"; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

[[ $EUID -eq 0 ]] || die "run as root (sudo)"

# --- settings: command line, else remembered, else default ----------------------------

declare -A saved=()
if [[ -f $CONF_FILE ]]; then
  # Plain KEY=value lines, read without executing anything.
  while IFS='=' read -r key value; do
    for name in "${REMEMBERED[@]}"; do
      [[ $key == "$name" ]] && saved[$key]=$value
    done
  done <"$CONF_FILE"
fi
setting() { # name, default
  local given=${!1:-}
  if [[ $given == none ]]; then
    printf ''
  elif [[ -n $given ]]; then
    printf '%s' "$given"
  else
    printf '%s' "${saved[$1]:-$2}"
  fi
}
ADMIN_USER=$(setting ADMIN_USER '')
SSH_ALLOW_FROM=$(setting SSH_ALLOW_FROM '')
HTTP_ALLOW_FROM=$(setting HTTP_ALLOW_FROM '')
REBOOT_TIME=$(setting REBOOT_TIME 04:30)
ADMIN_SSH_KEY="${ADMIN_SSH_KEY:-}"
DEPLOY_SSH_KEY="${DEPLOY_SSH_KEY:-}"
SKIP_SSH="${SKIP_SSH:-0}"

# --- preconditions -------------------------------------------------------------------

[[ -r /etc/debian_version ]] || die "this script targets Debian"
[[ $ADMIN_USER =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "set ADMIN_USER to a valid user name"
[[ $ADMIN_USER != root && $ADMIN_USER != "$DEPLOY_USER" ]] || die "ADMIN_USER must not be root or $DEPLOY_USER"
[[ $REBOOT_TIME =~ ^[0-2][0-9]:[0-5][0-9]$ ]] || die "REBOOT_TIME must look like 04:30"
if [[ -n $SSH_ALLOW_FROM ]]; then
  [[ $SSH_ALLOW_FROM =~ ^[0-9a-fA-F:.]+(/[0-9]{1,3})?$ ]] || die "SSH_ALLOW_FROM must be an address or a network (CIDR)"
fi
if [[ -n $HTTP_ALLOW_FROM ]]; then
  [[ $HTTP_ALLOW_FROM =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}(/[0-9]{1,2})?$ ]] || die "HTTP_ALLOW_FROM must be an IPv4 address or network"
fi

valid_key() { [[ $1 =~ ^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com|ssh-rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]]; }
if [[ -n $ADMIN_SSH_KEY ]]; then
  valid_key "$ADMIN_SSH_KEY" || die "ADMIN_SSH_KEY is not a single public key line"
fi
if [[ -n $DEPLOY_SSH_KEY ]]; then
  valid_key "$DEPLOY_SSH_KEY" || die "DEPLOY_SSH_KEY is not a single public key line"
fi

log "Settings (remembered in $CONF_FILE)"
printf '  %-16s %s\n' ADMIN_USER "$ADMIN_USER" SSH_ALLOW_FROM "${SSH_ALLOW_FROM:-anywhere}" \
  HTTP_ALLOW_FROM "${HTTP_ALLOW_FROM:-anywhere (80 and 443)}" REBOOT_TIME "$REBOOT_TIME"
install -d -m 700 -o root -g root "$CONF_DIR"
install -m 600 -o root -g root /dev/null "$CONF_FILE.new"
{
  printf '# Managed by deploy/bootstrap.sh: the settings of its last run.\n'
  for name in "${REMEMBERED[@]}"; do printf '%s=%s\n' "$name" "${!name}"; done
} >>"$CONF_FILE.new"
mv "$CONF_FILE.new" "$CONF_FILE"

export DEBIAN_FRONTEND=noninteractive

# --- packages ------------------------------------------------------------------------

log "Updating the system and installing base packages"
apt-get update -q
apt-get upgrade -y -q
apt-get install -y -q --no-install-recommends \
  ca-certificates curl gnupg sudo ufw fail2ban python3-systemd unattended-upgrades \
  apt-listchanges needrestart openssh-server iproute2

if [[ $(systemd-detect-virt 2>/dev/null || true) == kvm ]]; then
  log "KVM guest (Proxmox): QEMU guest agent, for clean shutdowns and consistent backups"
  apt-get install -y -q --no-install-recommends qemu-guest-agent
  systemctl enable --now qemu-guest-agent >/dev/null 2>&1 || true
fi

log "Setting the time zone to Europe/Zurich"
timedatectl set-timezone Europe/Zurich 2>/dev/null || ln -sf /usr/share/zoneinfo/Europe/Zurich /etc/localtime

# --- users ---------------------------------------------------------------------------

install_key() { # user, key line, [authorized_keys options]
  local user=$1 key=$2 options=${3:-} home dir file material
  home=$(getent passwd "$user" | cut -d: -f6)
  dir="$home/.ssh"
  file="$dir/authorized_keys"
  install -d -m 700 -o "$user" -g "$user" "$dir"
  touch "$file"
  # One line per key: replace an existing entry for the same key material.
  material=$(awk '{print $2}' <<<"$key")
  grep -vF -- "$material" "$file" >"$file.new" || true
  printf '%s\n' "${options:+$options }$key" >>"$file.new"
  mv "$file.new" "$file"
  chown "$user:$user" "$file"
  chmod 600 "$file"
}

log "Admin user: $ADMIN_USER (SSH key, sudo with password)"
if ! id "$ADMIN_USER" >/dev/null 2>&1; then
  adduser --disabled-password --comment '' "$ADMIN_USER"
fi
usermod -aG sudo "$ADMIN_USER"
[[ -n $ADMIN_SSH_KEY ]] && install_key "$ADMIN_USER" "$ADMIN_SSH_KEY"
admin_home=$(getent passwd "$ADMIN_USER" | cut -d: -f6)
[[ -s $admin_home/.ssh/authorized_keys ]] || die "$ADMIN_USER has no SSH key: set ADMIN_SSH_KEY"
if [[ $(passwd -S "$ADMIN_USER" | awk '{print $2}') != P ]]; then
  if [[ -t 0 ]]; then
    echo "Choose a password for $ADMIN_USER (used for sudo only; SSH accepts keys only):"
    passwd "$ADMIN_USER"
  else
    echo "warning: $ADMIN_USER has no password yet; run 'passwd $ADMIN_USER' before closing this session" >&2
  fi
fi

install -d -m 755 -o root -g root "$ROOT_DIR" "$ROOT_DIR/bin"
ssh_users="$ADMIN_USER"
if [[ -n $DEPLOY_SSH_KEY ]] || id "$DEPLOY_USER" >/dev/null 2>&1; then
  log "Deploy user: $DEPLOY_USER (push deploys only: no shell, no Docker group)"
  if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
    adduser --system --group --shell /bin/sh --home "/home/$DEPLOY_USER" "$DEPLOY_USER"
  fi
  # No password, but not locked either: sshd refuses key logins to locked accounts.
  usermod -p '*' "$DEPLOY_USER"
  # Never in the docker group, which is root-equivalent. It may run only the deploy
  # script as root, through sudo, with its arguments checked by deploy-ssh.
  gpasswd -d "$DEPLOY_USER" docker >/dev/null 2>&1 || true
  cat >/etc/sudoers.d/dartclub-deploy <<EOF
# Managed by deploy/bootstrap.sh
Defaults:$DEPLOY_USER !requiretty
$DEPLOY_USER ALL=(root) NOPASSWD: $ROOT_DIR/bin/deploy.sh
EOF
  chmod 440 /etc/sudoers.d/dartclub-deploy
  visudo -cf /etc/sudoers.d/dartclub-deploy >/dev/null
  if [[ -n $DEPLOY_SSH_KEY ]]; then
    # The key may only run the forced command: no shell, no forwarding, no PTY.
    install_key "$DEPLOY_USER" "$DEPLOY_SSH_KEY" "restrict,command=\"$ROOT_DIR/bin/deploy-ssh\""
  fi
  ssh_users+=" $DEPLOY_USER"
fi

# --- directories and env files -------------------------------------------------------

log "Directories under $ROOT_DIR (env files root-only, mode 600)"
for env in "${ENVIRONMENTS[@]}"; do
  install -d -m 700 -o root -g root "$ROOT_DIR/$env"
  [[ -e $ROOT_DIR/$env/.env ]] || install -m 600 -o root -g root /dev/null "$ROOT_DIR/$env/.env"
  chown root:root "$ROOT_DIR/$env/.env"
  chmod 600 "$ROOT_DIR/$env/.env"
done

# --- SSH -----------------------------------------------------------------------------

if [[ $SKIP_SSH != 1 ]]; then
  log "SSH: keys only, no root login, only: $ssh_users"
  # sshd keeps the first value it reads, and Debian's cloud images ship
  # 50-cloud-init.conf with PasswordAuthentication yes: this file sorts first.
  install -d -m 755 /etc/ssh/sshd_config.d
  cat >/etc/ssh/sshd_config.d/00-dartclub.conf <<EOF
# Managed by deploy/bootstrap.sh
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
PermitEmptyPasswords no
AllowUsers $ssh_users
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
EOF
  sshd -t || die "sshd configuration test failed; nothing was restarted"
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
fi

# --- firewall and fail2ban -----------------------------------------------------------

log "Firewall: HTTP from ${HTTP_ALLOW_FROM:-anywhere (80 and 443)}, SSH from ${SSH_ALLOW_FROM:-anywhere}"
ufw --force reset >/dev/null
# ufw resets Docker's DOCKER-USER chain only when its rules mention it (HTTP_ALLOW_FROM):
# empty it here, so a cleared setting leaves no old rule behind.
iptables -F DOCKER-USER 2>/dev/null || true
ip6tables -F DOCKER-USER 2>/dev/null || true
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
if [[ -n $SSH_ALLOW_FROM ]]; then
  ufw limit from "$SSH_ALLOW_FROM" to any port 22 proto tcp comment 'SSH (LAN only)' >/dev/null
else
  ufw limit 22/tcp comment 'SSH' >/dev/null
fi
if [[ -n $HTTP_ALLOW_FROM ]]; then
  # Behind the homelab's reverse proxy, which handles HTTPS: plain HTTP from it only.
  ufw allow from "$HTTP_ALLOW_FROM" to any port 80 proto tcp comment 'HTTP from the reverse proxy' >/dev/null
  # Ports published by Docker (Caddy's) bypass the rules above: Docker forwards them
  # before ufw's input rules see them. Docker's DOCKER-USER chain is where they can be
  # filtered. Only connections arriving on the external interface are concerned, so the
  # containers' own outgoing traffic is untouched.
  ext_if=$(ip -4 route show default | awk '{print $5; exit}')
  [[ -n $ext_if ]] || die "no default route: cannot tell the external interface"
  cat >>/etc/ufw/after.rules <<RULES

# Managed by deploy/bootstrap.sh: published container ports, from the reverse proxy only.
*filter
:DOCKER-USER - [0:0]
-A DOCKER-USER -i $ext_if -p tcp -m conntrack --ctorigdstport 80 --ctdir ORIGINAL -s $HTTP_ALLOW_FROM -j RETURN
-A DOCKER-USER -i $ext_if -p tcp -m conntrack --ctorigdstport 80 --ctdir ORIGINAL -j DROP
-A DOCKER-USER -i $ext_if -p tcp -m conntrack --ctorigdstport 443 --ctdir ORIGINAL -j DROP
-A DOCKER-USER -i $ext_if -p udp -m conntrack --ctorigdstport 443 --ctdir ORIGINAL -j DROP
-A DOCKER-USER -j RETURN
COMMIT
RULES
  cat >>/etc/ufw/after6.rules <<RULES

# Managed by deploy/bootstrap.sh: no published container port over IPv6 (the proxy uses IPv4).
*filter
:DOCKER-USER - [0:0]
-A DOCKER-USER -i $ext_if -p tcp -m multiport --dports 80,443 -j DROP
-A DOCKER-USER -i $ext_if -p udp --dport 443 -j DROP
-A DOCKER-USER -j RETURN
COMMIT
RULES
else
  ufw allow 80/tcp comment 'HTTP (redirect and ACME)' >/dev/null
  ufw allow 443/tcp comment 'HTTPS' >/dev/null
  ufw allow 443/udp comment 'HTTP/3' >/dev/null
fi
ufw --force enable

log "fail2ban on SSH (journal backend)"
cat >/etc/fail2ban/jail.d/dartclub.local <<'EOF'
# Managed by deploy/bootstrap.sh
[DEFAULT]
backend = systemd
banaction = ufw
bantime = 1h
bantime.increment = true
findtime = 10m
maxretry = 5

[sshd]
enabled = true
mode = aggressive
EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban

# --- automatic security updates -------------------------------------------------------

log "Automatic security updates, reboot window $REBOOT_TIME"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
cat >/etc/apt/apt.conf.d/52dartclub-unattended-upgrades <<EOF
// Managed by deploy/bootstrap.sh
Unattended-Upgrade::Origins-Pattern {
        "origin=Debian,codename=\${distro_codename},label=Debian-Security";
        "origin=Debian,codename=\${distro_codename}-security,label=Debian-Security";
        "origin=Docker,label=Docker CE";
};
Unattended-Upgrade::Remove-Unused-Dependencies "true";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "$REBOOT_TIME";
EOF

# --- Docker --------------------------------------------------------------------------

log "Docker Engine from Docker's Debian repository"
install -d -m 755 /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod 644 /etc/apt/keyrings/docker.asc
# shellcheck disable=SC1091
codename=$(. /etc/os-release && echo "$VERSION_CODENAME")
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update -q
apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin

# Log rotation for every container (Compose sets the same per service),
# no-new-privileges by default, and containers kept running across daemon upgrades.
install -d -m 755 /etc/docker
cat >/etc/docker/daemon.json.new <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "no-new-privileges": true,
  "live-restore": true
}
EOF
systemctl enable docker >/dev/null 2>&1 || true
# Restart Docker only when its settings change, so re-runs leave the containers alone.
if cmp -s /etc/docker/daemon.json.new /etc/docker/daemon.json; then
  rm /etc/docker/daemon.json.new
  systemctl is-active --quiet docker || systemctl start docker
else
  mv /etc/docker/daemon.json.new /etc/docker/daemon.json
  systemctl restart docker
fi

log "Done"
cat <<EOF

Before closing this session, check from your computer, in a NEW terminal:
  ssh $ADMIN_USER@<server>                                  works; on the server 'sudo true' asks for the password
  ssh root@<server>                                         Permission denied (publickey)
  ssh -o PubkeyAuthentication=no $ADMIN_USER@<server>       Permission denied (publickey)
Then follow docs/ops/vps.md, section 3 (checks) and section 4 (env files).
EOF
