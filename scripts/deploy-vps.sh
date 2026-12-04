#!/usr/bin/env bash
# =============================================================================
# BAHAU HRMS — Safe VPS Production/Staging Deployment Script
#
# Flow:
#   1. Read PREVIOUS_IMAGE_TAG from .deploy-state (if present)
#   2. Merge & validate .env securely (chmod 600, fail-closed TRUST_PROXY check)
#   3. Login to GHCR & pull immutable images (api, web, migrator) with retries
#   4. Ensure PostgreSQL is running & healthy
#   5. Create compressed pre-deploy pg_dump backup (retain 7 latest)
#   6. Run fail-fast Prisma migrate deploy via one-shot migrator container
#   7. Optional staging-only db:seed (strictly blocked on production)
#   8. Staged recreate: api -> healthy -> web -> healthy -> proxy (if Caddy mode)
#   9. Internal smoke checks (/api/v1/health database=connected, retired 410)
#  10. Auto-rollback to PREVIOUS_IMAGE_TAG on rollout or smoke-test failure
#  11. Persist .deploy-state & prune old images (keep 3 latest, NEVER prune volumes)
# =============================================================================

set -euo pipefail
umask 077

export COMPOSE_HTTP_TIMEOUT="${COMPOSE_HTTP_TIMEOUT:-300}"
export COMPOSE_PROGRESS="${COMPOSE_PROGRESS:-plain}"

DEPLOY_DIR="${DEPLOY_DIR:-$(pwd)}"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
DEPLOY_TARGET="${DEPLOY_TARGET:-all}"
RUN_SEED="${RUN_SEED:-false}"
USE_HOST_PROXY="${USE_HOST_PROXY:-false}"
STATE_FILE=".deploy-state"
ENV_FILE=".env"
BACKUP_DIR="backups"

cd "${DEPLOY_DIR}"

log() {
  printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

die() {
  printf '[%s] ERROR: %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*" >&2
  exit 1
}

# Build compose command args
COMPOSE_ARGS=(-f docker-compose.prod.yml)
if [ "${USE_HOST_PROXY}" = "true" ]; then
  COMPOSE_ARGS+=(-f docker-compose.host-proxy.yml)
fi

compose() {
  docker compose "${COMPOSE_ARGS[@]}" "$@"
}

# Safely read a KEY=VALUE entry from .env without executing shell expressions
read_env_var() {
  local key="$1"
  local file="${2:-$ENV_FILE}"
  if [ ! -f "${file}" ]; then
    return 0
  fi
  awk -F= -v k="${key}" '
    $0 ~ /^[[:space:]]*#/ || $0 ~ /^[[:space:]]*$/ { next }
    $1 == k {
      val = substr($0, index($0, "=") + 1)
    }
    END { print val }
  ' "${file}"
}

# Safely upsert KEY=VALUE into .env (atomic temp file, preserves other lines)
upsert_env_var() {
  local key="$1"
  local value="$2"
  local file="${3:-$ENV_FILE}"
  local tmp_file

  # Normalize multiline values (e.g., PEM keys) to single-line \n notation for Docker Compose .env
  value="${value//$'\r'/}"
  value="${value//$'\n'/\\n}"

  touch "${file}"
  chmod 600 "${file}"
  tmp_file="$(mktemp "${file}.tmp.XXXXXX")"
  chmod 600 "${tmp_file}"

  awk -v k="${key}" -v v="${value}" '
    BEGIN { updated = 0 }
    index($0, k "=") == 1 {
      print k "=" v
      updated = 1
      next
    }
    { print }
    END {
      if (!updated) {
        print k "=" v
      }
    }
  ' "${file}" > "${tmp_file}"

  mv "${tmp_file}" "${file}"
  chmod 600 "${file}"
}

# Guardrail: never allow seed on production
if [ "${RUN_SEED}" = "true" ] && [ "${DEPLOY_ENV}" != "staging" ]; then
  die "RUN_SEED=true is strictly prohibited on environment '${DEPLOY_ENV}' (staging only)."
fi

# -----------------------------------------------------------------------------
# Step 1: Read previous tags for auto-rollback
# -----------------------------------------------------------------------------
PREVIOUS_IMAGE_TAG=""
PREVIOUS_API_TAG=""
PREVIOUS_WEB_TAG=""
if [ -f "${STATE_FILE}" ]; then
  PREVIOUS_IMAGE_TAG="$(read_env_var "PREVIOUS_IMAGE_TAG" "${STATE_FILE}")"
  PREVIOUS_API_TAG="$(read_env_var "PREVIOUS_API_TAG" "${STATE_FILE}")"
  PREVIOUS_WEB_TAG="$(read_env_var "PREVIOUS_WEB_TAG" "${STATE_FILE}")"
fi
PREVIOUS_API_TAG="${PREVIOUS_API_TAG:-${PREVIOUS_IMAGE_TAG}}"
PREVIOUS_WEB_TAG="${PREVIOUS_WEB_TAG:-${PREVIOUS_IMAGE_TAG}}"
log "Starting BAHAU deploy | env=${DEPLOY_ENV} | target=${DEPLOY_TARGET} | host_proxy=${USE_HOST_PROXY} | prev_api=${PREVIOUS_API_TAG:-<none>} | prev_web=${PREVIOUS_WEB_TAG:-<none>}"

# -----------------------------------------------------------------------------
# Step 2: Merge environment variables securely into .env
# -----------------------------------------------------------------------------
MANAGED_KEYS=(
  IMAGE_PREFIX
  APP_DOMAIN
  WEB_BASE_URL
  CORS_ALLOWED_ORIGINS
  COOKIE_DOMAIN
  POSTGRES_USER
  POSTGRES_PASSWORD
  POSTGRES_DB
  SESSION_SECRET
  TRUST_PROXY
  ATTENDANCE_PUNCH_ENABLED
  ATTENDANCE_PUNCH_RATE_LIMIT_PER_USER_PER_MIN
  ATTENDANCE_PUNCH_RATE_LIMIT_PER_IP_PER_MIN
  ATTENDANCE_DEFAULT_MAX_ACCURACY_METERS
  ATTENDANCE_DEFAULT_MAX_LOCATION_AGE_SECONDS
  ATTENDANCE_DEFAULT_MAX_CLOCK_SKEW_SECONDS
  ATTENDANCE_EVIDENCE_RETENTION_DAYS
  PKI_PRIVATE_KEY_PEM
  PKI_PUBLIC_KEY_PEM
  CODEX_API_KEY
  CODEX_BASE_URL
  GROQ_API_KEY
  ALLOWED_AI_HOSTS
  BAHAU_AI_LOG_PATH
)

touch "${ENV_FILE}"
chmod 600 "${ENV_FILE}"

# Preserve existing per-service tags when doing a targeted (api-only / web-only) deploy
EXISTING_DEFAULT_TAG="$(read_env_var "IMAGE_TAG" "${ENV_FILE}")"
EXISTING_API_TAG="$(read_env_var "API_IMAGE_TAG" "${ENV_FILE}")"
EXISTING_WEB_TAG="$(read_env_var "WEB_IMAGE_TAG" "${ENV_FILE}")"
EXISTING_API_TAG="${EXISTING_API_TAG:-${EXISTING_DEFAULT_TAG}}"
EXISTING_WEB_TAG="${EXISTING_WEB_TAG:-${EXISTING_DEFAULT_TAG}}"

for key in "${MANAGED_KEYS[@]}"; do
  val="${!key:-}"
  if [ -n "${val}" ]; then
    upsert_env_var "${key}" "${val}" "${ENV_FILE}"
  fi
done

TARGET_IMAGE_TAG="${IMAGE_TAG:-${EXISTING_DEFAULT_TAG}}"
if [ -z "${TARGET_IMAGE_TAG}" ]; then
  die "Required variable 'IMAGE_TAG' is missing in both GitHub secrets and VPS ${ENV_FILE}."
fi

case "${DEPLOY_TARGET}" in
  api-only)
    upsert_env_var "API_IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    if [ -n "${EXISTING_WEB_TAG}" ]; then
      upsert_env_var "WEB_IMAGE_TAG" "${EXISTING_WEB_TAG}" "${ENV_FILE}"
    fi
    ;;
  web-only)
    upsert_env_var "WEB_IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    if [ -n "${EXISTING_API_TAG}" ]; then
      upsert_env_var "API_IMAGE_TAG" "${EXISTING_API_TAG}" "${ENV_FILE}"
    fi
    ;;
  *)
    DEPLOY_TARGET="all"
    upsert_env_var "IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    upsert_env_var "API_IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    upsert_env_var "WEB_IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    upsert_env_var "MIGRATOR_IMAGE_TAG" "${TARGET_IMAGE_TAG}" "${ENV_FILE}"
    ;;
esac

# Validate mandatory runtime variables exist in merged .env
REQUIRED_KEYS=(
  IMAGE_PREFIX
  POSTGRES_USER
  POSTGRES_PASSWORD
  POSTGRES_DB
  SESSION_SECRET
  CORS_ALLOWED_ORIGINS
)

for key in "${REQUIRED_KEYS[@]}"; do
  current_val="$(read_env_var "${key}" "${ENV_FILE}")"
  if [ -z "${current_val}" ]; then
    die "Required variable '${key}' is missing in both GitHub secrets and VPS ${ENV_FILE}."
  fi
done

EFFECTIVE_IMAGE_PREFIX="$(read_env_var "IMAGE_PREFIX" "${ENV_FILE}")"
EFFECTIVE_IMAGE_TAG="${TARGET_IMAGE_TAG}"
EFFECTIVE_API_TAG="$(read_env_var "API_IMAGE_TAG" "${ENV_FILE}")"
EFFECTIVE_WEB_TAG="$(read_env_var "WEB_IMAGE_TAG" "${ENV_FILE}")"
EFFECTIVE_POSTGRES_USER="$(read_env_var "POSTGRES_USER" "${ENV_FILE}")"
EFFECTIVE_POSTGRES_DB="$(read_env_var "POSTGRES_DB" "${ENV_FILE}")"
EFFECTIVE_TRUST_PROXY="$(read_env_var "TRUST_PROXY" "${ENV_FILE}")"

# Security guardrail: fail-closed on permissive TRUST_PROXY
case "${EFFECTIVE_TRUST_PROXY}" in
  true|TRUE|'*'|all|ALL)
    die "Refusing unsafe TRUST_PROXY='${EFFECTIVE_TRUST_PROXY}'. Must specify trusted proxy CIDR (e.g. 172.28.0.0/24)."
    ;;
esac

log "Configuration validated | target=${DEPLOY_TARGET} | image=ghcr.io/${EFFECTIVE_IMAGE_PREFIX}/*:${EFFECTIVE_IMAGE_TAG}"

# -----------------------------------------------------------------------------
# Step 3: Login to GHCR & pull only required immutable images with retry
# -----------------------------------------------------------------------------
GHCR_TOKEN_EFFECTIVE="${CR_PAT:-${GHCR_TOKEN:-}}"
GHCR_USER_EFFECTIVE="${GHCR_USER:-${GITHUB_ACTOR:-}}"

if [ -n "${GHCR_TOKEN_EFFECTIVE}" ] && [ -n "${GHCR_USER_EFFECTIVE}" ]; then
  log "Logging in to ghcr.io as ${GHCR_USER_EFFECTIVE}..."
  printf '%s' "${GHCR_TOKEN_EFFECTIVE}" | docker login ghcr.io -u "${GHCR_USER_EFFECTIVE}" --password-stdin
else
  log "No GHCR credentials supplied; assuming public packages or pre-authenticated host."
fi

PULL_SERVICES=(api web migrator)
if [ "${DEPLOY_TARGET}" = "api-only" ]; then
  PULL_SERVICES=(api)
elif [ "${DEPLOY_TARGET}" = "web-only" ]; then
  PULL_SERVICES=(web)
fi

log "Pulling ${PULL_SERVICES[*]} image(s) (tag=${EFFECTIVE_IMAGE_TAG})..."
PULL_OK="false"
for attempt in 1 2 3; do
  if compose --profile ops pull "${PULL_SERVICES[@]}"; then
    PULL_OK="true"
    break
  fi
  if [ "${attempt}" -lt 3 ]; then
    log "Image pull failed (attempt ${attempt}/3); retrying in 10s..."
    sleep 10
  fi
done
if [ "${PULL_OK}" != "true" ]; then
  die "Failed to pull images (${PULL_SERVICES[*]}) for tag '${EFFECTIVE_IMAGE_TAG}' after 3 attempts."
fi

# -----------------------------------------------------------------------------
# Step 4-7: PostgreSQL readiness, pre-deploy backup & Prisma migration (full deploy only)
# -----------------------------------------------------------------------------
if [ "${DEPLOY_TARGET}" = "all" ]; then
log "Ensuring PostgreSQL service is up..."
compose up -d postgres

log "Waiting for PostgreSQL readiness..."
PG_READY="false"
for attempt in $(seq 1 30); do
  if compose exec -T postgres pg_isready -U "${EFFECTIVE_POSTGRES_USER}" -d "${EFFECTIVE_POSTGRES_DB}" >/dev/null 2>&1; then
    PG_READY="true"
    break
  fi
  sleep 2
done
if [ "${PG_READY}" != "true" ]; then
  compose logs --tail=50 postgres || true
  die "PostgreSQL did not become ready within 60s."
fi
log "PostgreSQL is ready."

# -----------------------------------------------------------------------------
# Step 5: Pre-migration pg_dump backup (retain 7 latest backups)
# -----------------------------------------------------------------------------
mkdir -p "${BACKUP_DIR}"
BACKUP_STAMP="$(date -u +'%Y%m%d-%H%M%S')"
SAFE_TAG="${EFFECTIVE_IMAGE_TAG//[^A-Za-z0-9._-]/_}"
BACKUP_FILE="${BACKUP_DIR}/pre-deploy-${BACKUP_STAMP}-${SAFE_TAG}.sql.gz"

log "Creating pre-deploy PostgreSQL backup: ${BACKUP_FILE}"
if ! compose exec -T postgres pg_dump -U "${EFFECTIVE_POSTGRES_USER}" "${EFFECTIVE_POSTGRES_DB}" | gzip > "${BACKUP_FILE}"; then
  rm -f "${BACKUP_FILE}"
  die "Pre-deploy pg_dump backup failed. Aborting before migration."
fi

if [ ! -s "${BACKUP_FILE}" ]; then
  rm -f "${BACKUP_FILE}"
  die "Backup file '${BACKUP_FILE}' is empty. Aborting before migration."
fi
log "Backup saved ($(du -h "${BACKUP_FILE}" | awk '{print $1}'))."

# Retain only the newest pre-deploy backups (default: 5 to conserve VPS disk)
BACKUP_RETENTION_COUNT="${BACKUP_RETENTION_COUNT:-5}"
ls -1t "${BACKUP_DIR}"/pre-deploy-*.sql.gz 2>/dev/null | tail -n +"$((BACKUP_RETENTION_COUNT + 1))" | xargs -r rm -f || true

# -----------------------------------------------------------------------------
# Step 6: Fail-fast Prisma migration (NEVER run prisma db push on production)
# -----------------------------------------------------------------------------
log "Running one-shot Prisma migration (migrate deploy)..."
if ! compose --profile ops run --rm migrator; then
  die "Prisma migration failed. Existing api/web containers were left untouched. Backup: ${BACKUP_FILE}"
fi
log "Database migrations applied cleanly."

# -----------------------------------------------------------------------------
# Step 7: Optional staging-only database seed
# -----------------------------------------------------------------------------
  if [ "${RUN_SEED}" = "true" ] && [ "${DEPLOY_ENV}" = "staging" ]; then
    log "Running staging database seed (npm run db:seed)..."
    compose --profile ops run --rm migrator npm run db:seed
    log "Staging database seed completed."
  fi
else
  log "Skipping DB backup & Prisma migration for fast '${DEPLOY_TARGET}' deploy."
fi

# -----------------------------------------------------------------------------
# Helper: Wait for a container healthcheck & auto-rollback on failure
# -----------------------------------------------------------------------------
wait_for_healthy() {
  local container_name="$1"
  local max_attempts="${2:-24}"
  local sleep_seconds="${3:-5}"

  log "Waiting for ${container_name} to report healthy..."
  for attempt in $(seq 1 "${max_attempts}"); do
    local status
    status="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container_name}" 2>/dev/null || echo "missing")"
    if [ "${status}" = "healthy" ]; then
      log "${container_name} is healthy."
      return 0
    fi
    if [ "${status}" = "exited" ] || [ "${status}" = "dead" ]; then
      log "${container_name} terminated unexpectedly (status=${status})."
      return 1
    fi
    log "${container_name} status=${status} (${attempt}/${max_attempts})..."
    sleep "${sleep_seconds}"
  done

  log "${container_name} did not become healthy in time."
  return 1
}

rollback_release() {
  local reason="$1"
  log "ROLLBACK TRIGGERED (${DEPLOY_TARGET}): ${reason}"
  compose logs --tail=60 api web || true

  if [ "${DEPLOY_TARGET}" = "api-only" ]; then
    if [ -n "${PREVIOUS_API_TAG}" ] && [ "${PREVIOUS_API_TAG}" != "${EFFECTIVE_IMAGE_TAG}" ]; then
      log "Restoring API_IMAGE_TAG=${PREVIOUS_API_TAG} and recreating api..."
      upsert_env_var "API_IMAGE_TAG" "${PREVIOUS_API_TAG}" "${ENV_FILE}"
      compose pull api >/dev/null 2>&1 || true
      compose up -d --no-deps --force-recreate api || true
      wait_for_healthy "bahau-api" 18 5 || true
      die "Deployment failed (${reason}). Rolled back api to '${PREVIOUS_API_TAG}'."
    fi
  elif [ "${DEPLOY_TARGET}" = "web-only" ]; then
    if [ -n "${PREVIOUS_WEB_TAG}" ] && [ "${PREVIOUS_WEB_TAG}" != "${EFFECTIVE_IMAGE_TAG}" ]; then
      log "Restoring WEB_IMAGE_TAG=${PREVIOUS_WEB_TAG} and recreating web..."
      upsert_env_var "WEB_IMAGE_TAG" "${PREVIOUS_WEB_TAG}" "${ENV_FILE}"
      compose pull web >/dev/null 2>&1 || true
      compose up -d --no-deps --force-recreate web || true
      wait_for_healthy "bahau-web" 18 5 || true
      die "Deployment failed (${reason}). Rolled back web to '${PREVIOUS_WEB_TAG}'."
    fi
  elif [ -n "${PREVIOUS_IMAGE_TAG}" ] && [ "${PREVIOUS_IMAGE_TAG}" != "${EFFECTIVE_IMAGE_TAG}" ]; then
    log "Restoring IMAGE_TAG=${PREVIOUS_IMAGE_TAG} in ${ENV_FILE} and recreating api + web..."
    upsert_env_var "IMAGE_TAG" "${PREVIOUS_IMAGE_TAG}" "${ENV_FILE}"
    upsert_env_var "API_IMAGE_TAG" "${PREVIOUS_API_TAG:-${PREVIOUS_IMAGE_TAG}}" "${ENV_FILE}"
    upsert_env_var "WEB_IMAGE_TAG" "${PREVIOUS_WEB_TAG:-${PREVIOUS_IMAGE_TAG}}" "${ENV_FILE}"
    compose pull api web >/dev/null 2>&1 || true
    compose up -d --no-deps --force-recreate api web || true
    wait_for_healthy "bahau-api" 18 5 || true
    wait_for_healthy "bahau-web" 18 5 || true
    die "Deployment failed (${reason}). Rolled back api/web to '${PREVIOUS_IMAGE_TAG}'."
  fi

  die "Deployment failed (${reason}). No distinct previous tag available for auto-rollback."
}

# -----------------------------------------------------------------------------
# Step 8: Staged rollout (only targeted services)
# -----------------------------------------------------------------------------
if [ "${DEPLOY_TARGET}" = "all" ] || [ "${DEPLOY_TARGET}" = "api-only" ]; then
  log "Recreating api service..."
  if ! compose up -d --no-deps --force-recreate api; then
    rollback_release "Failed to recreate api container"
  fi
  if ! wait_for_healthy "bahau-api" 24 5; then
    rollback_release "bahau-api failed healthcheck"
  fi
fi

if [ "${DEPLOY_TARGET}" = "all" ] || [ "${DEPLOY_TARGET}" = "web-only" ]; then
  log "Recreating web service..."
  if ! compose up -d --no-deps --force-recreate web; then
    rollback_release "Failed to recreate web container"
  fi
  if ! wait_for_healthy "bahau-web" 24 5; then
    rollback_release "bahau-web failed healthcheck"
  fi
fi

if [ "${USE_HOST_PROXY}" != "true" ] && [ "${DEPLOY_TARGET}" = "all" ]; then
  log "Ensuring built-in Caddy reverse proxy is running..."
  compose up -d --no-deps proxy
fi

# -----------------------------------------------------------------------------
# Step 9: Internal smoke tests (scoped to deployed services)
# -----------------------------------------------------------------------------
if [ "${DEPLOY_TARGET}" = "all" ] || [ "${DEPLOY_TARGET}" = "api-only" ]; then
  log "Running internal smoke test: /api/v1/health (database === connected)..."
  if ! compose exec -T api node -e "
    fetch('http://127.0.0.1:4000/api/v1/health')
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok || body?.data?.database !== 'connected') {
          console.error('Unexpected health payload:', r.status, body);
          process.exit(1);
        }
        console.log('Health OK: database=' + body.data.database);
      })
      .catch((err) => { console.error(err); process.exit(1); });
  "; then
    rollback_release "Smoke check failed: /api/v1/health did not report database=connected"
  fi

  log "Running internal smoke test: retired /api/v1/attendance/kiosk-status must return 410..."
  if ! compose exec -T api node -e "
    fetch('http://127.0.0.1:4000/api/v1/attendance/kiosk-status')
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (r.status !== 410 || body?.error?.code !== 'ENDPOINT_RETIRED') {
          console.error('Expected 410 ENDPOINT_RETIRED, got:', r.status, body);
          process.exit(1);
        }
        console.log('Retired endpoint check OK: 410 ENDPOINT_RETIRED');
      })
      .catch((err) => { console.error(err); process.exit(1); });
  "; then
    rollback_release "Smoke check failed: /api/v1/attendance/kiosk-status did not return 410 ENDPOINT_RETIRED"
  fi
fi

if [ "${DEPLOY_TARGET}" = "all" ] || [ "${DEPLOY_TARGET}" = "web-only" ]; then
  log "Running internal smoke test: web /login HTTP 200..."
  if ! compose exec -T web node -e "
    fetch('http://127.0.0.1:3000/login')
      .then((r) => {
        if (!r.ok) {
          console.error('Web /login returned status:', r.status);
          process.exit(1);
        }
        console.log('Web /login OK: HTTP ' + r.status);
      })
      .catch((err) => { console.error(err); process.exit(1); });
  "; then
    rollback_release "Smoke check failed: web /login did not return HTTP 200"
  fi
fi

# -----------------------------------------------------------------------------
# Step 10: Persist deployment state & clean ALL unused images (NEVER prune volumes)
# -----------------------------------------------------------------------------
cat > "${STATE_FILE}" <<EOF
PREVIOUS_IMAGE_TAG=${EFFECTIVE_IMAGE_TAG}
PREVIOUS_API_TAG=${EFFECTIVE_API_TAG:-${EFFECTIVE_IMAGE_TAG}}
PREVIOUS_WEB_TAG=${EFFECTIVE_WEB_TAG:-${EFFECTIVE_IMAGE_TAG}}
LAST_DEPLOY_TARGET=${DEPLOY_TARGET}
LAST_DEPLOY_ENV=${DEPLOY_ENV}
LAST_DEPLOYED_AT=$(date -u +'%Y-%m-%dT%H:%M:%SZ')
EOF
chmod 600 "${STATE_FILE}"

log "Disk usage before cleanup:"
df -h / | tail -n 1 || true

log "Cleaning stopped containers, unused images, and build cache (volumes untouched)..."
docker container prune -f >/dev/null 2>&1 || true
docker image prune -a -f >/dev/null 2>&1 || true
docker builder prune -f --keep-storage=256MB >/dev/null 2>&1 || true

# NEVER run 'docker volume prune' — protects postgres_data, bahau_storage (PKI keys), caddy_data!
log "Disk usage after cleanup:"
df -h / | tail -n 1 || true
docker system df || true

log "Deployment completed successfully! target=${DEPLOY_TARGET} | api=${EFFECTIVE_API_TAG:-${EFFECTIVE_IMAGE_TAG}} | web=${EFFECTIVE_WEB_TAG:-${EFFECTIVE_IMAGE_TAG}}"
