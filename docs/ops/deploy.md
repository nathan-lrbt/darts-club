# Deploying the back-office

Every merge to `main` builds the admin image, scans it and publishes it to GHCR as
`ghcr.io/<owner>/darts-club-admin:<git sha>` and `:main` (workflow "Admin image"). The image
records its commit in `APP_VERSION`. What happens next depends on the environment (design
decision 25):

| Environment          | How a new version arrives                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| staging (homelab VM) | a timer on the VM checks every 5 minutes for a new `:main` image and deploys it                            |
| production (VPS)     | you run the "Deploy production" workflow, a reviewer approves it, and it asks the server to deploy one SHA |

Both end in the same script, `deploy.sh <env> <sha>`:

1. pulls the image for that SHA
2. starts it with `docker compose up --wait`, which waits for the image's healthcheck on
   `/api/health`
3. checks that the running app reports that SHA
4. if any step fails, starts the previous version again and reports the failure

GitHub never connects to the homelab, and the production key can only start a deploy: it
cannot open a shell or change the scripts on the server.

## 1. Before the first deploy

- **Server ready:** bootstrap and checks done ([vps.md](vps.md), sections 3 and 4).
- **Env file filled in:** `/opt/dartclub/<env>/.env` ([vps.md](vps.md), section 5),
  including `SITE_ADDRESS`.
- **DNS:** the environment's host name points to the server, or to the home address for
  staging (task 1b.4).
- **HTTPS:** on the VPS, Caddy gets its certificate from Let's Encrypt at the first start
  (port 80 reachable from the internet). On the staging VM, NPM handles HTTPS and Caddy
  serves plain HTTP behind it ([vps.md](vps.md), section 1.3).
- **Image visibility:** the GHCR package `darts-club-admin` must be **public** (GitHub →
  your profile → Packages → `darts-club-admin` → Package settings → Change visibility), so
  servers pull it without credentials. The image holds no secrets.

## 2. Install the deploy files

From the repository's `deploy/` folder copied to the server (as for the bootstrap):

```bash
sudo ./install-files.sh staging      # on the homelab VM: also turns on the pull timer
sudo ./install-files.sh production   # on the VPS
```

It copies `deploy.sh`, `pull-deploy.sh`, `deploy-ssh`, `compose.yaml` and `Caddyfile` to
`/opt/dartclub` (owned by root). **Run it again after every change to `deploy/`**: servers
never update these files on their own.

## 3. Staging: pull deploys

After `install-files.sh staging`, the timer runs at most 5 minutes later. To deploy at once
or watch:

Check now, see what it did, see the next run, and read the recorded versions (the folder is
root-only, hence `sudo`):

```bash
sudo systemctl start dartclub-pull-deploy@staging.service
journalctl -u dartclub-pull-deploy@staging.service -n 30
systemctl list-timers 'dartclub-pull-deploy@*'
sudo sh -c 'cd /opt/dartclub/staging && head current previous failed 2>/dev/null'
```

- `current`: the SHA running now; `previous`: the one before (the rollback target).
- `failed`: a SHA that did not become healthy. It is not retried; the next merge to `main`
  publishes a newer image, which is tried normally.
- To pause deploys: `sudo systemctl stop dartclub-pull-deploy@staging.timer` (and `start`
  to resume).

## 4. Production: approved push deploys

### Set up once

1. On a trusted computer, create a key used only for this:
   `ssh-keygen -t ed25519 -N '' -C dartclub-deploy -f dartclub-deploy`.
2. On the VPS, add its **public** half by running the bootstrap again with the same
   settings plus `DEPLOY_SSH_KEY="$(cat dartclub-deploy.pub)"`, then
   `sudo ./install-files.sh production`.
3. In GitHub → Settings → Environments → `production` (required reviewer already set):
   - secret `DEPLOY_SSH_KEY`: the **private** key file's content
   - variable `DEPLOY_HOST`: the VPS address
   - variable `DEPLOY_KNOWN_HOSTS`: the output of `ssh-keyscan <VPS address>`, compared
     with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` run on the VPS
   - variable `SITE_URL`: `https://<production host>`
4. Delete the private key file from your computer.

### Each deploy

GitHub → Actions → **Deploy production** → Run workflow on `main`. Leave the SHA empty to
deploy the latest `main`, or give an older SHA to roll back on purpose. Approve the
deployment when asked. The run ends with a check that the public `/api/health` reports that
SHA.

## 5. Rolling back by hand

On the server, deploy any SHA that still exists in GHCR:

```bash
sudo /opt/dartclub/bin/deploy.sh staging <sha>
```

(`production` on the VPS.)

On staging, a newer `main` image will replace it at the next timer run: stop the timer
first if the rollback must stay.

## 6. Testing the automatic rollback

On staging, in a quiet moment, deploy an image that can never become healthy: a local copy
of the running image whose healthcheck always fails, under a made-up SHA.

The lines are short, carry no comments and use no here-document, so they survive copy and
paste even when the terminal indents them. The back-office is down for about a minute.

```bash
img=ghcr.io/nathan-lrbt/darts-club-admin
current=$(sudo cat /opt/dartclub/staging/current)
echo "running: $current"
broken=ffffffffffffffffffffffffffffffffffffffff
echo "FROM $img:$current" > /tmp/broken.Dockerfile
echo 'HEALTHCHECK --interval=2s --retries=2 CMD ["false"]' >> /tmp/broken.Dockerfile
sudo docker build -q -t "$img:$broken" -f /tmp/broken.Dockerfile /tmp
sudo WAIT_TIMEOUT=30 /opt/dartclub/bin/deploy.sh staging "$broken"
sudo cat /opt/dartclub/staging/current
sudo docker image rm "$img:$broken"
rm /tmp/broken.Dockerfile
```

Expected: `deploy.sh` ends with `error: deploy of ffff… failed; rolled back to <current>`, and
the `sudo cat` after it prints the same SHA as `running:`.

Record the result in the pull request or issue that tracks task 1b.5.
