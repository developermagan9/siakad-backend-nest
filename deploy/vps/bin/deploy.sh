#!/usr/bin/env bash
# Deploy SIAKAD di VPS. Dipanggil GitHub Actions (lewat ci-entry.sh) atau admin secara manual:
#   deploy.sh migrate <tag>    jalankan migrasi skema dengan image siakad-migrations:<tag>
#   deploy.sh backend <tag>    ganti backend ke image siakad-backend:<tag> (rollback otomatis bila gagal)
#   deploy.sh rollback         kembali ke tag backend sebelumnya
#   deploy.sh status           tag yang sedang jalan + health
set -euo pipefail

ROOT=/opt/siakad
STATE=$ROOT/state/release.env
LOG=$ROOT/state/deploy.log
HEALTH_URL=http://127.0.0.1:8180/actuator/health
COMPOSE=(docker compose --project-directory "$ROOT" -f "$ROOT/compose.yaml" --env-file "$ROOT/.env" --env-file "$STATE")

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$LOG" >&2; }
die() { log "GAGAL: $*"; exit 1; }
get_state() { grep -E "^$1=" "$STATE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
set_state() {
  local tmp; tmp=$(mktemp "$ROOT/state/.release.XXXXXX")
  grep -vE "^$1=" "$STATE" 2>/dev/null >"$tmp" || true
  printf '%s=%s\n' "$1" "$2" >>"$tmp"
  mv "$tmp" "$STATE"
}
check_tag() { [[ "${1:-}" =~ ^[0-9a-f]{7,40}$ ]] || die "tag tidak valid: '${1:-}' (harus SHA commit)"; }

# Kunci agar dua deploy tidak berjalan bersamaan.
exec 9>"$ROOT/state/.lock"
flock -w 600 9 || die "deploy lain masih berjalan"
touch "$STATE"

ensure_mysql() {
  "${COMPOSE[@]}" up -d --wait mysql >/dev/null 2>&1 || die "MySQL tidak sehat"
}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS -m 3 "$HEALTH_URL" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

switch_backend() {
  set_state BACKEND_TAG "$1"
  "${COMPOSE[@]}" up -d --no-deps backend >/dev/null
}

prune_images() {
  # Simpan 3 image terbaru per repo; yang sedang dipakai tidak akan terhapus oleh Docker.
  local repo=$1
  docker image ls "$repo" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' | sort -r | tail -n +4 | cut -f2 |
    xargs -r docker image rm >/dev/null 2>&1 || true
}

case "${1:-}" in
  migrate)
    tag=${2:-}; check_tag "$tag"
    docker image inspect "siakad-migrations:$tag" >/dev/null 2>&1 || die "image siakad-migrations:$tag belum dimuat"
    ensure_mysql
    log "migrasi siakad-migrations:$tag"
    # shellcheck disable=SC1091
    set -a; . "$ROOT/.env"; set +a
    docker run --rm --network siakad-net \
      -e DB_URL=jdbc:mysql://mysql:3306/siakad \
      -e MIGRATOR_DB_USER=siakad_migrator -e MIGRATOR_DB_PASSWORD="$SIAKAD_MIGRATOR_DB_PASSWORD" \
      "siakad-migrations:$tag" migrate || die "migrasi gagal"
    set_state MIGRATIONS_TAG "$tag"
    prune_images siakad-migrations
    log "migrasi selesai ($tag)"
    ;;
  backend)
    tag=${2:-}; check_tag "$tag"
    docker image inspect "siakad-backend:$tag" >/dev/null 2>&1 || die "image siakad-backend:$tag belum dimuat"
    ensure_mysql
    prev=$(get_state BACKEND_TAG)
    log "deploy backend $tag (sebelumnya: ${prev:-tidak ada})"
    switch_backend "$tag"
    if healthy; then
      [ -n "$prev" ] && [ "$prev" != "$tag" ] && set_state PREVIOUS_BACKEND_TAG "$prev"
      prune_images siakad-backend
      log "backend $tag sehat"
    else
      docker logs --tail 40 siakad-backend >&2 || true
      if [ -n "$prev" ] && [ "$prev" != "$tag" ]; then
        log "backend $tag tidak sehat, rollback ke $prev"
        switch_backend "$prev"
        healthy || log "PERINGATAN: rollback ke $prev juga tidak sehat"
      fi
      die "backend $tag tidak sehat"
    fi
    ;;
  rollback)
    prev=$(get_state PREVIOUS_BACKEND_TAG)
    [ -n "$prev" ] || die "tidak ada versi sebelumnya"
    cur=$(get_state BACKEND_TAG)
    log "rollback backend $cur → $prev"
    switch_backend "$prev"
    set_state PREVIOUS_BACKEND_TAG "$cur"
    healthy || die "backend $prev tidak sehat"
    log "rollback selesai"
    ;;
  status)
    echo "backend:    $(get_state BACKEND_TAG)"
    echo "sebelumnya: $(get_state PREVIOUS_BACKEND_TAG)"
    echo "migrasi:    $(get_state MIGRATIONS_TAG)"
    curl -fsS -m 3 "$HEALTH_URL" && echo || echo "health: tidak tersedia"
    ;;
  *)
    sed -n '2,8p' "$0" >&2; exit 2 ;;
esac
