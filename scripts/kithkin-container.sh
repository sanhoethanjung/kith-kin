#!/bin/bash
# ============================================================================
# kith-kin — dedicated PostgreSQL container provisioning (Path A, isolation L4)
# ----------------------------------------------------------------------------
# RUN LOCATION: on the Oracle Cloud VM 168.107.16.250 (NOT on local WSL).
#   Local WSL is blocked from the VM (ssh:22 / db:55952) by Zscaler, so run
#   this from OCI Cloud Shell -> ssh, or paste it into cloud-init user_data.
#     ssh -i ~/.ssh/oracle_kanban ubuntu@168.107.16.250   # then run this
#
# WHAT IT DOES (idempotent): starts a kith-kin-only postgres:16 container
# `kithkin-pg` on :55952. The container env (POSTGRES_USER/PASSWORD/DB)
# auto-creates the `kithkin` database and `kithkin_app` role on first boot,
# so NO Cloud Shell CREATE DATABASE/ROLE is needed (that was the L3 approach).
#
# The kanban `kanban-pg` container (:55951) is left untouched — this adds a
# second, isolated instance on the same VM.
#
# USAGE (APP_PW is injected at run time, never committed):
#   sudo APP_PW='your-strong-password' bash scripts/kithkin-container.sh
# ============================================================================
set -e
export DEBIAN_FRONTEND=noninteractive

: "${APP_PW:?APP_PW env var is required (kithkin_app DB password)}"

# Docker (idempotent) — usually already present on the kanban VM
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
usermod -aG docker ubuntu || true

# kith-kin PostgreSQL 16 container (idempotent).
# First boot: POSTGRES_* env auto-creates database `kithkin` + role `kithkin_app`.
if ! docker ps -a --format '{{.Names}}' | grep -q '^kithkin-pg$'; then
  docker run -d --name kithkin-pg --restart unless-stopped \
    -e POSTGRES_USER=kithkin_app \
    -e POSTGRES_PASSWORD="$APP_PW" \
    -e POSTGRES_DB=kithkin \
    -p 55952:5432 \
    -v kithkin-pgdata:/var/lib/postgresql/data \
    postgres:16
fi

# Open firewall port 55952 (Ubuntu default iptables blocks it).
# Insert at rule 6 to sit alongside the existing 22 / 55951 ACCEPT rules.
if ! iptables -C INPUT -p tcp --dport 55952 -j ACCEPT 2>/dev/null; then
  iptables -I INPUT 6 -p tcp --dport 55952 -j ACCEPT
  netfilter-persistent save 2>/dev/null || (apt-get install -y iptables-persistent && netfilter-persistent save) || true
fi

sleep 8
echo "=== docker ps ==="
docker ps --format '{{.Names}} {{.Status}} {{.Ports}}'
echo "=== pg_isready ==="
docker exec kithkin-pg pg_isready -U kithkin_app
echo "KITHKIN_CONTAINER_DONE"
# → DATABASE_URL=postgresql://kithkin_app:<APP_PW>@168.107.16.250:55952/kithkin
