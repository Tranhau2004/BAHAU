# Handoff Tiến Độ — DevOps (Docker, Docker Compose, GitHub Actions CI/CD)

Ngày cập nhật: 2026-12-03 | Repository: `D:\Documents\GitHub\BAHAU`

Tài liệu này tổng hợp chính xác **phần đã làm xong** và **phần còn lại** để agent tiếp theo tiếp quản và hoàn tất ngay không cần điều tra lại từ đầu.

---

## 1. Quyết định đã chốt từ người dùng

1. **Không dùng branch protection** → Xóa `.github/workflows/branch-protection.yml`.
2. **Deploy 100% thủ công** → `.github/workflows/deploy.yml` chỉ kích hoạt bằng `workflow_dispatch` (khi người dùng bấm tay mới deploy), có các input:
   - `environment`: `production` | `staging`
   - `run_seed`: `boolean` (mặc định `false`; chỉ chạy seed khi chủ động chọn ở staging)
   - `rollback_tag`: `string` (mặc định rỗng; nếu điền SHA tag cũ thì bỏ qua bước build, nhảy thẳng tới bước deploy/rollback trên VPS)
3. **Reverse Proxy**: Mặc định tích hợp sẵn **Caddy** trong `docker-compose.prod.yml` (tự cấp HTTPS Let's Encrypt — bắt buộc cho Geolocation chấm công), đồng thời giữ sẵn file override `docker-compose.host-proxy.yml` + `docker/nginx.example.conf` nếu VPS đã có Nginx/Cloudflare Tunnel.
4. **Giữ nguyên các thay đổi hiện có trong workspace**:
   - Đã hoàn tất trước đó (không revert): toàn bộ tính năng chấm công cá nhân IP + Geolocation (xem `docs/plan/2026-12-03-attendance-ip-location/verification-report.md`).
   - Thay đổi sẵn có từ trước: `apps/api/src/services/payslip-pdf.builder.ts` và `tests/payroll-engine.test.mjs`.

---

## 2. Những gì ĐÃ LÀM XONG (trên đĩa, sẵn sàng dùng)

| File | Trạng thái | Chi tiết |
|---|---|---|
| `apps/web/next.config.mjs` | Đã sửa | Đã thêm `output: "standalone"`, giữ nguyên `rewrites()` với `API_URL`. |
| `.dockerignore` | Đã tạo | Loại trừ `node_modules`, `.git`, `.next`, `dist`, `docs/`, `tests/`, `.agents/`, `.claude/`, `.codex/`, `.qwen/`, `Complete my task/`, `storage/`, `.env*`. |
| `docker/Dockerfile` | Đã tạo | Multi-stage, multi-target (`api`, `web`, `migrator`) trên `node:22-bookworm-slim` + BuildKit `--mount=type=cache,target=/root/.npm`: <br>• `api`: có `fonts-dejavu-core` (xuất PDF phiếu lương tiếng Việt), non-root `USER node`, `/app/storage/{pki,uploads,exports}`, `HEALTHCHECK` kiểm tra `/api/v1/health` có `data.database === "connected"`. <br>• `web`: Next.js standalone, `mkdir -p /app/apps/web/public` an toàn, non-root `USER node`, `HEALTHCHECK` vào `/login`. <br>• `migrator`: Prisma CLI + `packages/database` + `packages/contracts`, non-root `USER node`, mặc định `prisma migrate deploy`. |
| `docker-compose.yml` | Đã sửa | Giữ `postgres` mặc định cho dev; thêm `migrator`, `api`, `web` dưới `profiles: ["full"]` để test full stack local bằng `docker compose --profile full up --build`. |
| `docker-compose.prod.yml` | Đã tạo | Chuẩn production: 2 mạng `bahau_edge` (`172.28.0.0/24`) & `bahau_internal` (`internal: true`), `postgres` (`pgvector:pg17`, không mở port host), `migrator` (`profiles: ["ops"]`), `api` (`init: true`, volume `bahau_storage:/app/storage`, `TRUST_PROXY=172.28.0.0/24`), `web` (`init: true`, `API_URL=http://api:4000`), `proxy` (`caddy:2.9-alpine` mở 80/443). |
| `docker-compose.host-proxy.yml` | Đã tạo | Override tắt `proxy` và bind `api` (`127.0.0.1:4000`) + `web` (`127.0.0.1:3000`) cho VPS đã có Nginx/Cloudflare Tunnel. |
| `docker/Caddyfile` | Đã tạo | Tự cấp HTTPS theo `APP_DOMAIN`, chặn `/metrics` từ bên ngoài, route `/api/v1/*` thẳng tới `api:4000` (ghi đè `X-Forwarded-For {remote_host}`), giữ `/api/ai-stream` và `/*` đi vào `web:3000`, bật `Permissions-Policy "geolocation=(self), camera=(), microphone=()"`. |
| `docker/nginx.example.conf` | Đã tạo | Cấu hình Nginx mẫu đồng bộ với `Caddyfile` (`/api/v1/` → `127.0.0.1:4000` với `$remote_addr`, `/` → `127.0.0.1:3000`, chặn `/metrics`). |
| `.env.production.example` | Đã tạo | Đầy đủ biến production khớp 100% với codebase BAHAU (`IMAGE_PREFIX`, `IMAGE_TAG`, `APP_DOMAIN`, `SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, `COOKIE_DOMAIN`, `TRUST_PROXY`, `ATTENDANCE_*`, `PKI_*`, `CODEX_*`, `GROQ_API_KEY`). |

---

## 3. Những gì CHƯA LÀM (Todo cho agent tiếp theo)

Thực hiện lần lượt 4 bước sau:

### Bước A — Xóa 2 workflow cũ bị hỏng/không cần dùng
1. **Xóa** `.github/workflows/test.yml` (copy từ dự án cũ `cloudschool`, chạy Playwright trong `tests/` vốn không có `package.json`).
2. **Xóa** `.github/workflows/branch-protection.yml` (người dùng xác nhận không cần).

### Bước B — Tạo `.github/workflows/ci.yml`
- Trigger: `push` / `pull_request` (trên `main`, `dev`) + `workflow_dispatch`.
- `concurrency`: `group: ci-${{ github.ref }}`, `cancel-in-progress: true`.
- Chạy song song 3 job:
  1. **`build-and-unit`** (Node 22 + `actions/setup-node@v4` cache `npm`):
     - `npm ci`
     - `npm run db:generate`
     - `npm run build --workspace=@bahau/contracts`
     - `npm run build --workspace=@bahau/database`
     - `npm run build --workspace=@bahau/api`
     - `npm run build --workspace=@bahau/web`
     - Kiểm tra file `apps/web/.next/standalone/apps/web/server.js` tồn tại.
     - Chạy các test không cần DB:
       - `node tests/attendance-contracts-migration.test.mjs`
       - `node tests/attendance-policy-ip.test.mjs`
       - `node tests/kiosk-biometric.test.mjs`
       - `node tests/rbac-face-attendance-payroll.test.mjs`
       - `npm run test:payroll`
  2. **`integration-postgres`** (gắn `services.postgres`: `pgvector/pgvector:pg17` với healthcheck `pg_isready`):
     - `npm ci` → `npm run db:generate` → build `contracts`, `database`, `api`.
     - Chạy `npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma` trên PostgreSQL 17 thật.
     - Chạy `node tests/attendance-concurrency-db.test.mjs` và `node tests/attendance-endpoints.test.mjs` đối chiếu với PostgreSQL thật.
  3. **`docker-validate`**:
     - `docker compose -f docker-compose.yml config -q`
     - `docker compose -f docker-compose.prod.yml config -q` (với dummy env bắt buộc)
     - `docker compose -f docker-compose.prod.yml -f docker-compose.host-proxy.yml config -q`
     - `bash -n scripts/deploy-vps.sh`

### Bước C — Viết lại `.github/workflows/deploy.yml` + tạo `scripts/deploy-vps.sh`
1. **`.github/workflows/deploy.yml`** (100% thủ công `workflow_dispatch`):
   - Inputs:
     - `environment`: choice (`production`, `staging`), default `production`
     - `run_seed`: boolean, default `false` (chỉ được phép khi `environment == 'staging'`)
     - `rollback_tag`: string, default `""`
     - `use_host_proxy`: boolean, default `false` (nếu `true` thì chạy kèm `-f docker-compose.host-proxy.yml`)
   - `concurrency`: `group: deploy-${{ inputs.environment }}`, `cancel-in-progress: false`.
   - **Job 1 (`prepare`)**: Tính `image_prefix` lowercase (`${{ github.repository }}`), xác định `target_tag` = `inputs.rollback_tag || sha-<12chars>`, cờ `skip_build = inputs.rollback_tag != ''`.
   - **Job 2 (`build`)**: `if: needs.prepare.outputs.skip_build != 'true'`, `strategy.matrix.target: [api, web, migrator]` (chạy song song 3 target):
     - `docker/setup-buildx-action@v3`, `docker/login-action@v3` (GHCR bằng `GITHUB_TOKEN`), `docker/build-push-action@v6`.
     - `context: .`, `file: ./docker/Dockerfile`, `target: ${{ matrix.target }}`.
     - `cache-from: type=gha,scope=${{ matrix.target }}`, `cache-to: type=gha,scope=${{ matrix.target }},mode=max`.
     - Tags: `ghcr.io/${{ image_prefix }}/${{ matrix.target }}:${{ target_tag }}` và thêm `:latest` (khi `environment == 'production'`) hoặc `:staging` (khi `environment == 'staging'`).
   - **Job 3 (`deploy`)**: `needs: [prepare, build]`, `if: always() && needs.prepare.result == 'success' && (needs.build.result == 'success' || needs.build.result == 'skipped')`, `environment: ${{ inputs.environment }}`:
     - SCP đồng bộ lên `${{ secrets.VPS_DEPLOY_PATH }}`: `docker-compose.prod.yml`, `docker-compose.host-proxy.yml`, `docker/Caddyfile`, `scripts/deploy-vps.sh`.
     - SSH chạy `bash scripts/deploy-vps.sh` với env truyền an toàn từ GitHub Environment Secrets.
2. **`scripts/deploy-vps.sh`** (`set -euo pipefail`):
   - Đọc `PREVIOUS_IMAGE_TAG` từ `.deploy-state` (nếu có).
   - Cập nhật/merge `.env` an toàn (`chmod 600 .env`) với đúng các biến của BAHAU (`IMAGE_PREFIX`, `IMAGE_TAG`, `APP_DOMAIN`, `WEB_BASE_URL`, `CORS_ALLOWED_ORIGINS`, `COOKIE_DOMAIN`, `POSTGRES_*`, `SESSION_SECRET`, `TRUST_PROXY`, `ATTENDANCE_PUNCH_ENABLED`, `CODEX_*`, `GROQ_API_KEY`, `PKI_*` — không dùng biến cũ `JWT_SECRET`/`CORS_ORIGIN`).
   - `docker login ghcr.io` bằng `CR_PAT` (fallback `GHCR_TOKEN`).
   - Pull 3 image (`api`, `web`, `migrator`) với retry 3 lần.
   - Start `postgres` và chờ `pg_isready`.
   - **Backup DB trước migration**: `docker compose ... exec -T postgres pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > backups/pre-deploy-$(date +%Y%m%d-%H%M%S)-${IMAGE_TAG}.sql.gz` (giữ 7 bản gần nhất).
   - **Chạy migration fail-fast**: `docker compose ... run --rm migrator` (TUYỆT ĐỐI không chạy `prisma db push` trên production).
   - Nếu `RUN_SEED=true` và `DEPLOY_ENV=staging`: chạy `docker compose ... run --rm migrator npm run db:seed`.
   - Recreate `api` → chờ `bahau-api` đạt `healthy` → recreate `web` → chờ `bahau-web` đạt `healthy` → bật/giữ `proxy` (trừ khi `USE_HOST_PROXY=true`).
   - Smoke check nội bộ:
     - `docker compose ... exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/health')..."` xác nhận `database === "connected"`.
     - Xác nhận route cũ `/api/v1/attendance/kiosk-status` trả `410`.
   - **Auto-rollback**: Nếu recreate hoặc smoke check lỗi và có `PREVIOUS_IMAGE_TAG`, khôi phục `IMAGE_TAG=$PREVIOUS_IMAGE_TAG` trong `.env`, `up -d --no-deps --force-recreate api web`, in log lỗi và `exit 1`.
   - Ghi nhận `PREVIOUS_IMAGE_TAG=$IMAGE_TAG` vào `.deploy-state`, dọn image cũ giữ 3 bản gần nhất (TUYỆT ĐỐI không `docker volume prune`).

### Bước D — Tài liệu vận hành & Verification
1. Tạo `docs/devops-deployment.md`:
   - Danh sách chính xác **GitHub Environment Secrets** cho `staging` & `production` (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_PORT`, `VPS_DEPLOY_PATH`, `CR_PAT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SESSION_SECRET`, `APP_DOMAIN`, `WEB_BASE_URL`, `CORS_ALLOWED_ORIGINS`, `COOKIE_DOMAIN`, `TRUST_PROXY`, `ATTENDANCE_PUNCH_ENABLED`, và các secret tùy chọn `PKI_*`, `CODEX_*`, `GROQ_API_KEY`).
   - Hướng dẫn cài VPS lần đầu (Docker Engine + Compose plugin, UFW chỉ mở 22/80/443, SSH deploy user).
   - Hướng dẫn bấm deploy tay & rollback 1 click bằng `rollback_tag`.
2. **Chạy kiểm chứng trên máy local**:
   - Kiểm tra YAML hợp lệ cho `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.host-proxy.yml`.
   - Chạy build full chain xác nhận `output: "standalone"` tạo đúng `apps/web/.next/standalone/apps/web/server.js`:
     ```bash
     npm run db:generate
     npm run build --workspace=@bahau/contracts
     npm run build --workspace=@bahau/database
     npm run build --workspace=@bahau/api
     npm run build --workspace=@bahau/web
     ```
   - Chạy lại hồi quy các test hiện có:
     ```bash
     node tests/attendance-contracts-migration.test.mjs
     node tests/attendance-policy-ip.test.mjs
     node tests/attendance-concurrency-db.test.mjs
     node tests/attendance-endpoints.test.mjs
     node tests/rbac-face-attendance-payroll.test.mjs
     node tests/kiosk-biometric.test.mjs
     npm run test:payroll
     ```
   - Lưu ý môi trường máy hiện tại: **không có Docker CLI / PostgreSQL / Bash trên PATH Windows** (cần ghi rõ trong báo cáo kết quả phần nào đã test thật, phần nào chờ verify trên GitHub Actions runner Ubuntu).

---

## 4. Lưu ý kỹ thuật quan trọng (tránh bẫy)

- **Route `/api/ai-stream` thuộc Next.js (`apps/web/src/app/api/ai-stream/route.ts`)**: Proxy chỉ định tuyến `/api/v1/*` tới Express (`api:4000`), còn `/api/ai-stream` giữ nguyên đi vào `web:3000` (đã sửa đúng trong `docker/Caddyfile` và `docker/nginx.example.conf`).
- **Healthcheck API**: Endpoint `/api/v1/health/readiness` trả HTTP 200 kể cả khi DB offline (do chế độ Zero-Crash fallback). Vì vậy Docker/deploy **bắt buộc** kiểm tra `/api/v1/health` và trường `data.database === "connected"`.
- **Fonts tiếng Việt cho PDF phiếu lương**: `payslip-pdf.builder.ts` đọc `/usr/share/fonts/truetype/dejavu/DejaVuSerif*.ttf` → `docker/Dockerfile` target `api` đã cài `fonts-dejavu-core`. Không xóa gói này.
- **Volume `/app/storage`**: Chứa khóa ký số `dau-keypair.json` (`pki.service.ts`) và PDF export (`pdf-export.service.ts`) → không bao giờ dùng `docker volume prune` trong script deploy.
- **Chấm công IP + Geolocation**: Cấm đặt `TRUST_PROXY=true` hoặc `*`. Với Caddy mặc định trên mạng `bahau_edge` (`172.28.0.0/24`), đặt `TRUST_PROXY=172.28.0.0/24`.
