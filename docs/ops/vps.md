# Servers: setup, hardening and rebuild

The back-office (the admin app and its Caddy proxy) runs in Docker on two servers that we
operate ourselves (design decision 25):

| Environment | Server                                        | Deploys                                   |
| ----------- | --------------------------------------------- | ----------------------------------------- |
| staging     | a Debian 13 VM on the owner's Proxmox homelab | the VM pulls each new `main` image itself |
| production  | a Debian 13 VPS in Switzerland or the EU      | GitHub Actions over SSH, after approval   |

Neither server holds a database or customer data at rest: only the stateless admin image,
its env file and the container logs. Either can be rebuilt from this repository and its env
file in under an hour.

`deploy/bootstrap.sh` hardens both. This page covers creating each server, running the
script, checking the result, and the rebuild runbook. Deploying is in [deploy.md](deploy.md).

## 1. Staging: the homelab VM

### Before you start: can the internet reach your home?

Compare the **WAN address** shown in your router with the address a "what is my IP"
website reports.

- **Same address:** fine.
- **Different, or the WAN address starts with `100.64`–`100.127`, `10.`, `172.16`–`172.31` or
  `192.168`:** there is another NAT in front of your router. If it is your own modem, put it
  in bridge mode or forward the ports on it too. If it is the ISP's (carrier-grade NAT, CGNAT),
  port forwarding cannot work: ask the ISP for a public IPv4 address, or use a tunnel (for
  example Cloudflare Tunnel) instead of sections 1.3 and 1.4.

Also check that the ISP does not block inbound ports 80 and 443 (rare in Switzerland).

### 1.1 Create the VM (Proxmox)

- **Image:** Debian 13 (netinst ISO, or the official cloud image with cloud-init).
- **Resources:** 2 vCPU, 2–4 GB RAM, 20 GB disk (VirtIO SCSI), VirtIO network.
- **Options:** turn on **QEMU Guest Agent** (the bootstrap installs the agent inside), and
  **Start at boot**.
- **Install:** SSH server only, no desktop. Add your SSH public key (cloud-init, or copy it
  after the install).
- Give the VM a fixed LAN address (a DHCP reservation in the router).

### 1.2 Keep it apart from your home network

The VM is reachable from the internet, so a compromise must not reach your other devices.

- **Best:** a separate VLAN or DMZ for the VM (VLAN tag on its network device in Proxmox,
  with a matching network on the router) whose traffic to the home LAN is blocked.
- **Otherwise:** turn on the Proxmox firewall for the VM and block outgoing traffic to the home
  LAN range, except the router (gateway and DNS). Allow incoming SSH from your computer's
  address only.

### 1.3 How requests reach the VM

The homelab already has a reverse proxy, **Nginx Proxy Manager (NPM)**, that receives the
router's ports 80 and 443 for every site at home. It handles HTTPS for staging too:

```
internet ──443──▶ router ──▶ NPM (Let's Encrypt certificate, HTTPS) ──HTTP :80──▶ VM: Caddy ──▶ admin
```

- **Router:** ports 80 and 443 go to NPM, not to the VM. **Never forward port 22.**
- **NPM proxy host** for `staging.<domain>`:
  - Details: scheme `http`, the VM's LAN address, port `80`
  - SSL: a Let's Encrypt certificate, **Force SSL**, **HTTP/2**, **HSTS**
  - no custom headers: NPM already sends `X-Forwarded-For` and `X-Forwarded-Proto`, which
    Caddy trusts from private addresses, so the app sees the real client address (rate
    limits) and knows the request was HTTPS
  - Advanced → custom Nginx configuration, for the larger headers of a signed-in session
    (Supabase's session cookies, the security headers):

    ```nginx
    proxy_buffer_size 32k;
    proxy_buffers 8 32k;
    proxy_busy_buffers_size 64k;
    large_client_header_buffers 4 32k;
    ```

    Without it, signing in to the back-office fails: NPM answers the sign-in with **502**
    (`upstream sent too big header` in its error log) although Caddy and the app answered
    200, and the page shows "This page couldn't load". The last line is for the requests
    that carry those cookies back (otherwise 400 "Request Header Or Cookie Too Large").
- **Caddy on the VM** serves plain HTTP only: `SITE_ADDRESS=http://staging.<domain>` in the
  env file (section 5). With `https` (or no scheme), Caddy would redirect NPM's plain-HTTP
  requests to HTTPS, which loops forever.
- **Firewall on the VM:** only NPM may reach port 80, and 443 stays closed (bootstrap setting
  `HTTP_ALLOW_FROM`, section 3). SSH is from the LAN only (`SSH_ALLOW_FROM`).

Without a reverse proxy at home, forward 80/tcp, 443/tcp and 443/udp from the router to the
VM instead, leave `HTTP_ALLOW_FROM` empty and give `SITE_ADDRESS` without a scheme: Caddy then
gets the certificate itself, as on the VPS.

### 1.4 DNS and a changing home address

The staging subdomain gets an **A record** pointing to the home public address (task 1b.4,
in the Infomaniak DNS zone). If that address changes from time to time, use Infomaniak's
**dynamic DNS** for the subdomain and keep it updated from the VM or the router (for
example with `ddclient`). The dynamic DNS credentials go in a root-only file on the VM,
never in the repository.

### 1.5 Backups

In Proxmox, schedule a **backup job** for the VM (daily, keep at least 7) to storage
outside the VM's disk, and take a **snapshot** before risky changes (system upgrades).

## 2. Production: the VPS

- **Size and image:** 2 vCPU, 2–4 GB RAM, **Debian 13**, in Switzerland or the EU.
- **Access:** add your SSH public key when creating the server. Never use a password.
- **Account:** turn on MFA for the provider account before anything else.
- **Snapshots:** turn on the provider's automatic snapshots or backups (daily, at least
  7 kept).
- **Provider firewall** (if offered): allow inbound TCP 22, 80, 443 and UDP 443 only.

## 3. Run the bootstrap

From your computer, copy the `deploy/` folder to the server and connect:

```bash
scp -r deploy <initial-user>@<server>:~/
ssh <initial-user>@<server>
cd deploy
```

**Staging VM** (SSH from the home LAN only, HTTP from NPM only; adjust both to your network):

```bash
sudo ADMIN_USER=<your-user> ADMIN_SSH_KEY="<your public key>" \
  SSH_ALLOW_FROM=<home LAN, e.g. 192.168.1.0/24> HTTP_ALLOW_FROM=<NPM's LAN address> ./bootstrap.sh
```

**Production VPS** (SSH from anywhere, key only; the CI deploy key is added in task 1b.5
with `DEPLOY_SSH_KEY="<public key>"`):

```bash
sudo ADMIN_USER=<your-user> ADMIN_SSH_KEY="<your public key>" ./bootstrap.sh
```

The script asks for a password for `<your-user>`. It is used **only by sudo**: SSH accepts
keys only.

**Settings go after `sudo`.** `HTTP_ALLOW_FROM=… sudo ./bootstrap.sh` does not work: sudo
drops variables set before it.

**Re-runs remember the settings.** Each run saves `ADMIN_USER`, `SSH_ALLOW_FROM`,
`HTTP_ALLOW_FROM` and `REBOOT_TIME` in `/etc/dartclub/bootstrap.conf` (root-only) and prints
them at the start. So after updating the `deploy/` folder, `sudo ./bootstrap.sh` alone
re-applies the same configuration. To change a setting, give only that one; to clear one, give
`none` (e.g. `HTTP_ALLOW_FROM=none`). Keys are not remembered: they stay installed. Every run
is safe to repeat, and Docker restarts only when its own settings change.

**Keep this first session open** until the checks in section 4 pass in a second terminal:
if anything goes wrong, you can still fix it from the open session.

### What it does

| Area      | Setting                                                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Users     | `<your-user>`: SSH key, `sudo` with password                                                                                                                                                                                               |
| CI user   | production only (`DEPLOY_SSH_KEY`): `deploy`, no password, not in the `docker` group, may run only `/opt/dartclub/bin/deploy.sh`                                                                                                           |
| CI key    | `restrict,command="/opt/dartclub/bin/deploy-ssh"`: it can only start a deploy, with no shell, PTY or forwarding                                                                                                                            |
| SSH       | keys only, no root login, no keyboard-interactive, `AllowUsers`, no agent/TCP/X11 forwarding, 3 tries, 30 s to log in                                                                                                                      |
| Firewall  | ufw: deny inbound by default; 80/tcp, 443/tcp and 443/udp open, or only 80/tcp from `HTTP_ALLOW_FROM` (also enforced for Docker's published ports, which bypass ufw's own rules); 22/tcp rate-limited, from `SSH_ALLOW_FROM` only when set |
| fail2ban  | SSH jail on the systemd journal, aggressive mode, bans of 1 h growing on repeat offences, applied through ufw                                                                                                                              |
| Updates   | unattended Debian security updates and Docker updates, automatic reboot at 04:30 (Europe/Zurich) when needed                                                                                                                               |
| Docker    | Docker Engine and the Compose plugin from Docker's repository; logs rotated (10 MB × 5), `no-new-privileges`, `live-restore`                                                                                                               |
| Files     | `/opt/dartclub/{staging,production}/` mode 700, each with a root-only `.env` (mode 600); `/opt/dartclub/bin` for deploy scripts                                                                                                            |
| Proxmox   | QEMU guest agent when the server is a KVM guest                                                                                                                                                                                            |
| Time zone | Europe/Zurich                                                                                                                                                                                                                              |

The CI user never gets Docker access directly: membership of the `docker` group is
equivalent to root. The Docker socket is never mounted into a container.

**Docker and ufw:** ports published by Docker bypass ufw's rules. The stacks publish only 80
and 443: open to everyone on the VPS, and filtered in Docker's `DOCKER-USER` chain on the
staging VM when `HTTP_ALLOW_FROM` is set. Never publish another port (a database, an admin
UI) to the host: use `expose` and the internal Compose network instead.

## 4. Checks after the bootstrap

From your computer, in a **new** terminal:

```bash
ssh <your-user>@<server>                                  # works
sudo true                                                 # (on the server) asks for the password
ssh root@<server>                                         # Permission denied (publickey)
ssh -o PubkeyAuthentication=no <your-user>@<server>       # Permission denied (publickey), no password prompt
```

**External port scan**, from **outside** the server's network. For the homelab VM, scanning
your own public address from inside the home network is misleading: use a phone hotspot or
another connection.

```bash
nmap -Pn -p- <public address>               # homelab: only 80 and 443 (NPM); VPS: 22, 80 and 443
sudo nmap -Pn -sU -p 443 <public address>   # open|filtered
```

Before Caddy runs (task 1b.5), 80 and 443 may show as `closed` rather than `open`: they pass
the firewall but nothing answers yet. Every other port must show as `filtered`.

On the server:

```bash
sudo ufw status verbose
sudo fail2ban-client status sshd
sudo sshd -T | grep -E 'permitrootlogin|passwordauthentication|allowusers'
sudo unattended-upgrade --dry-run -d 2>&1 | grep 'Allowed origins'
docker version && docker compose version
```

Record the date and the results in the pull request or issue that tracks task 1b.3.

## 5. Env files

Each environment reads `/opt/dartclub/<env>/.env`. Edit it on the server only
(`sudo nano /opt/dartclub/staging/.env`), never commit it, and keep it `root:root`, mode 600. The variables (names only; the values come from the Supabase dashboard and Vault):

| Variable                   | Value                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `APP_ENV`                  | `staging` or `production`                                                                    |
| `SITE_ADDRESS`             | the host name: `http://staging.<domain>` behind NPM (section 1.3), `app.<domain>` on the VPS |
| `SUPABASE_URL`             | the Supabase project URL                                                                     |
| `SUPABASE_PUBLISHABLE_KEY` | the project's publishable key                                                                |
| `STAFF_DEVICE_HMAC_KEY`    | the Vault secret `staff_device_hmac_key` of that project                                     |
| `SENTRY_DSN`               | the admin project's DSN (optional until task 1.13)                                           |

The deploy script (task 1b.5) sets `ADMIN_IMAGE` and `APP_VERSION` itself.

## 6. Day-to-day operations

- **Logs:** `sudo docker compose -p dartclub-staging logs -f --tail 100` (or
  `dartclub-production`). Logs rotate at 10 MB × 5 per container.
- **Updates:** security updates install every night and the server reboots at 04:30 when a
  kernel or library update needs it; the containers restart on their own
  (`restart: unless-stopped`). After a reboot, check `docker ps`.
- **Other updates:** once a month, `sudo apt update && sudo apt full-upgrade`, then reboot
  in a quiet hour (on the homelab, take a Proxmox snapshot first).
- **Access:** only named maintainers have accounts on the servers, and MFA on the Proxmox and
  provider accounts (see `SECURITY.md`). To remove someone, delete their user and their key,
  and rotate the CI deploy key if they ever had it.

## 7. Rebuild runbook

When a server is lost, compromised or replaced:

1. **If compromised:** cut it off first (stop the VM or remove the port forwarding at home;
   detach the network in the provider dashboard for the VPS). Rotate every secret that was in
   its env file (`SECURITY.md` → "If a secret leaks") and, for production, the CI deploy key.
   Do not restore a backup or snapshot taken after the suspected compromise.
2. Create a new server (section 1 or 2), or restore the latest clean backup and skip to
   step 5.
3. Run the bootstrap (section 3) and the checks (section 4).
4. Recreate the env file (section 5) from the Supabase dashboard and Vault.
5. Point the DNS record to the new address if it changed (task 1b.4).
6. Production: update the pinned host key in the GitHub `production` environment
   (`ssh-keyscan <server>`). Then deploy the latest version (task 1b.5).
7. Check `https://<site>/api/health`, sign in to the back-office, and check that the bar
   screen and the staff tablet reconnect.
