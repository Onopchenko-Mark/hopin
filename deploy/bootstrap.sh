#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server for HopIn; safe to run again.
# Run it as the default sudo user (ubuntu), passing the public half of the
# GitHub Actions deploy key:
#
#   sudo bash bootstrap.sh "$(cat hopin-deploy.pub)"
#
# Installs updates, unattended security upgrades, Docker Engine with the
# compose plugin (from Docker's apt repository) and rotated container logs,
# adds a 2 GB swapfile when there is no swap, creates the "deploy" user that
# the Release workflow logs in as, creates /srv/hopin, installs the nightly
# database backup, and turns off SSH password logins (key logins, including
# the ubuntu user's, keep working).
#
# BOOTSTRAP_IN_CONTAINER=1 skips what needs a real machine (enabling swap,
# starting or reloading services), for testing in an ubuntu:24.04 container.
set -euo pipefail

key=${1:-}
in_container=${BOOTSTRAP_IN_CONTAINER:-0}
[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0 'ssh-ed25519 AAAA...'" >&2; exit 1; }
# One line of a public key (a private key would pass ssh-keygen -l as well)
if ! [[ $key =~ ^(ssh|ecdsa|sk)-[^[:space:]]+\ [A-Za-z0-9+/=]+(\ [^[:cntrl:]]*)?$ ]] ||
  ! ssh-keygen -lf - <<<"$key" >/dev/null 2>&1; then
  echo "Usage: sudo bash $0 'ssh-ed25519 AAAA... (the deploy public key)'" >&2
  exit 1
fi

log() { printf '\n== %s\n' "$*"; }
export DEBIAN_FRONTEND=noninteractive
apt_opts=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

log "Updating packages"
apt-get update
apt-get "${apt_opts[@]}" upgrade
apt-get "${apt_opts[@]}" install ca-certificates curl jq cron unattended-upgrades

log "Enabling unattended security upgrades"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

log "Installing Docker"
install -d -m 755 /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# shellcheck source=/dev/null
codename=$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get "${apt_opts[@]}" install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

log "Rotating container logs"
# Merged into any existing daemon.json; settings already there win
daemon=/etc/docker/daemon.json
[[ -s $daemon ]] || echo '{}' >"$daemon"
jq '.["log-driver"] //= "json-file" | .["log-opts"] = {"max-size": "10m", "max-file": "3"} + (.["log-opts"] // {})' \
  "$daemon" >"$daemon.new"
if cmp -s "$daemon" "$daemon.new"; then
  rm "$daemon.new"
else
  mv "$daemon.new" "$daemon"
  [[ $in_container == 1 ]] || systemctl restart docker
fi
[[ $in_container == 1 ]] || systemctl enable --now docker

log "Adding swap"
if [[ -n $(swapon --show --noheadings) ]]; then
  echo "Swap already active"
else
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  [[ $in_container == 1 ]] || swapon /swapfile
fi

log "Creating the deploy user"
# '*' is no password at all (unlike a locked account, SSH keys still work)
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --password '*' deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
auth=/home/deploy/.ssh/authorized_keys
touch "$auth"
# "restrict": commands and scp only, no forwarding or terminal
grep -qF "$(cut -d' ' -f2 <<<"$key")" "$auth" || echo "restrict $key" >>"$auth"
chown deploy:deploy "$auth"
chmod 600 "$auth"

log "Creating /srv/hopin"
install -d -m 750 -o deploy -g deploy /srv/hopin /srv/hopin/deploy /srv/hopin/deploy/proxy
install -d -m 700 -o deploy -g deploy /srv/hopin/backups

log "Installing the nightly database backup"
cat >/etc/cron.d/hopin-backup <<'EOF'
# Nightly dump of the HopIn database at 03:00, kept for 14 days
0 3 * * * deploy cd /srv/hopin && docker compose -f compose.prod.yaml --env-file .env.prod exec -T postgres pg_dump -U hopin -Fc hopin > backups/hopin-$(date +\%F).dump && find backups -name '*.dump' -mtime +14 -delete
EOF
chmod 644 /etc/cron.d/hopin-backup

log "Turning off SSH password logins"
admin=${SUDO_USER:-ubuntu}
admin_keys=$(getent passwd "$admin" | cut -d: -f6)/.ssh/authorized_keys
if [[ ! -s $admin_keys ]]; then
  echo "WARNING: $admin has no SSH key in $admin_keys; leaving password logins on"
else
  # Files in sshd_config.d are read in order and the first value wins, so
  # this one comes before the cloud image's own settings
  cat >/etc/ssh/sshd_config.d/05-hopin.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
  if ! sshd -t; then
    rm /etc/ssh/sshd_config.d/05-hopin.conf
    echo "sshd rejected the new settings; left SSH unchanged" >&2
    exit 1
  fi
  [[ $in_container == 1 ]] || systemctl try-reload-or-restart ssh
fi

host_key=$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
cat <<EOF

== Done. Next steps (see "Deploy to production" in README.md):

1. GitHub secret DEPLOY_KNOWN_HOSTS (replace <host> with DEPLOY_HOST, the
   static IP):
     <host> $host_key

2. As the deploy user (sudo -iu deploy), create /srv/hopin/.env.prod with
   fresh secrets, then set APP_HOST, API_HOST and the optional settings:
     cd /srv/hopin
     curl -fsSL https://raw.githubusercontent.com/Onopchenko-Mark/hopin/main/.env.prod.example -o .env.prod
     chmod 600 .env.prod
     for v in POSTGRES_PASSWORD REDIS_PASSWORD JWT_SECRET NEXTAUTH_SECRET; do
       sed -i "s/^\$v=\$/\$v=\$(openssl rand -hex 32)/" .env.prod
     done
     nano .env.prod

3. Still as deploy, the Let's Encrypt contact for the proxy:
     echo LETSENCRYPT_EMAIL=you@example.com > /srv/hopin/deploy/proxy/.env

4. If the GHCR packages are private, log in once as deploy with a token
   that has the read:packages scope:
     docker login ghcr.io -u <github-user>

5. Run the Release workflow from the GitHub Actions tab.
EOF
[[ ! -f /var/run/reboot-required ]] || echo $'\nThe updates need a reboot: sudo reboot'
