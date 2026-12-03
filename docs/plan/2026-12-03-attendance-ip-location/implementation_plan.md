# Kế hoạch DevOps: Docker, Docker Compose & GitHub Actions CI/CD cho BAHAU

## 1. Đánh giá hiện trạng trong repository

Qua kiểm tra toàn bộ repo, dự án **đã có file cấu hình khung nhưng đang sai/chưa chạy được** (do được sao chép từ dự án cũ `cloudschool`):

| Thành phần | Hiện trạng | Vấn đề cần xử lý |
|---|---|---|
| `.github/workflows/deploy.yml` | Đã tồn tại (295 dòng) | **Hỏng hoàn toàn với BAHAU**: trỏ tới `./backend/Dockerfile` & `./frontend/Dockerfile` (không tồn tại); kiểm tra container `cloudschool-backend`; ghi sai env (`JWT_SECRET`, `CORS_ORIGIN` thay vì `SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, `TRUST_PROXY`); dùng fallback `prisma db push` + chạy `db:seed` trực tiếp trên production (rủi ro mất/lệch dữ liệu); chưa có auto-rollback khi deploy lỗi. |
| `.github/workflows/test.yml` | Đã tồn tại (108 dòng) | **Hỏng với BAHAU**: chạy `npm ci` + Playwright trong thư mục `tests/` (vốn không có `package.json`), dùng biến `TENANT_CODE`, `PARENT_EMAIL` của dự án khác; chưa chạy test suite thật của BAHAU trên PostgreSQL. |
| `.github/workflows/branch-protection.yml` | Đã tồn tại (35 dòng) | **Sẽ xóa bỏ** theo yêu cầu (không dùng branch protection). |
| `docker-compose.yml` | Chỉ có dịch vụ `postgres` (`pgvector/pgvector:pg17`) | Chỉ phục vụ local dev DB, chưa có `api`, `web`, `migrator`, reverse proxy HTTPS và cô lập network. |
| `Dockerfile` / `.dockerignore` | **Chưa có** | Chưa đóng gói container cho monorepo npm workspaces (`@bahau/contracts`, `@bahau/database`, `@bahau/api`, `@bahau/web`). |
| `apps/web/next.config.mjs` | Chưa bật `output: "standalone"` | Build Docker mặc định cho Next.js sẽ rất nặng (~1.2GB) và khởi động/pull chậm. |

### Các điểm đặc thù của BAHAU cần thiết kế đúng ngay từ đầu
1. **Monorepo npm workspaces**: `apps/api` phụ thuộc `@bahau/contracts` + `@bahau/database` (Prisma Client + `@node-rs/argon2`); `apps/web` phụ thuộc `@bahau/contracts`.
2. **Xuất PDF phiếu lương tiếng Việt**: `apps/api/src/services/payslip-pdf.builder.ts` đọc font hệ thống `/usr/share/fonts/truetype/dejavu/DejaVuSerif*.ttf`. Image API **bắt buộc** cài `fonts-dejavu-core` (trên nền `node:22-bookworm-slim` để tương thích 100% glibc với `@node-rs/argon2` và Prisma Engine).
3. **Lưu trữ bền vững cho PKI & Export**: `pki.service.ts` lưu khóa ký số RSA-2048 tại `/app/storage/pki/dau-keypair.json` và `pdf-export.service.ts` ghi vào `/app/storage/exports`. Cần volume `bahau_storage` riêng (không mất khóa ký số sau mỗi lần deploy).
4. **Chấm công IP + Geolocation**: Trình duyệt điện thoại bắt buộc **HTTPS** và backend yêu cầu `TRUST_PROXY` khớp chính xác subnet reverse proxy (cấm `TRUST_PROXY=true`, cấm mở port `4000`/`5432` ra ngoài internet).
5. **Graceful shutdown & Healthcheck**: `apps/api/src/server.ts` đã hỗ trợ `SIGTERM` drain `WorkerQueue` và disconnect Prisma; cần `init: true` trong Compose và healthcheck kiểm tra thực sự `database === "connected"` tại `/api/v1/health` (vì `/health/readiness` trả 200 ngay cả khi DB degraded do chế độ Zero-Crash fallback).

---

## 2. Kiến trúc mục tiêu (Nhanh & Chuẩn DevOps)

```mermaid
flowchart LR
  User["Browser / Mobile (HTTPS)"] --> Proxy["Reverse Proxy (Caddy/Nginx)\nTLS + Overwrite X-Forwarded-For"]
  subgraph EdgeNet["Docker Network: bahau_edge"]
    Proxy -->|"/api/* & /metrics(blocked ext)"| API["bahau-api :4000\n(non-root, node:22-slim + DejaVu)"]
    Proxy -->|"/*"| Web["bahau-web :3000\n(non-root, Next standalone)"]
  end
  subgraph InternalNet["Docker Network: bahau_internal (internal: true)"]
    API --> PG["postgres (pgvector:pg17)\nVolume: postgres_data"]
    Migrator["bahau-migrator (one-shot)\nprisma migrate deploy"] --> PG
  end
  API --> Storage["Volume: bahau_storage\n(/app/storage: pki, uploads, exports)"]
```

```mermaid
flowchart TD
  PR["Push / PR (dev, main)"] --> CI["ci.yml (Fast Parallel CI)"]
  CI --> LintBuild["Build Chain + Typecheck\n(contracts -> database -> api -> web)"]
  CI --> RealDBTest["PostgreSQL 17 Service Container\nprisma migrate deploy + 7 Test Suites"]
  CI --> SecScan["npm audit + Dockerfile/Compose validation"]

  Release["Merge / Manual Dispatch"] --> BuildImg["deploy.yml: BuildKit Parallel Multi-Target\n(api, web, migrator -> GHCR + GHA Cache)"]
  BuildImg --> PreBackup["VPS SSH: pg_dump backup (giữ 7 bản)"]
  PreBackup --> Pull["Pull immutable SHA tags"]
  Pull --> Migrate["Run bahau-migrator (migrate deploy, fail-fast)"]
  Migrate --> Rollout["Recreate api -> Wait Healthy -> Recreate web -> Smoke Test"]
  Rollout -->|Pass| Cleanup["Prune old images (giữ 3 bản, giữ volumes)"]
  Rollout -->|Fail| Rollback["Auto-rollback về PREVIOUS_IMAGE_TAG"]
```

### Tối ưu tốc độ build & deploy
- **Một Dockerfile gốc (multi-stage, multi-target)** tại `docker/Dockerfile` với 3 target đầu ra (`api`, `web`, `migrator`) dùng chung lớp cài `npm ci` và build `@bahau/contracts` + `@bahau/database`:
  - Copy riêng `package.json`, `package-lock.json` và 4 workspace `package.json` trước → **tầng `npm ci` được cache tuyệt đối** nếu lockfile không đổi.
  - Dùng BuildKit cache mount `--mount=type=cache,target=/root/.npm` + GitHub Actions cache `type=gha,scope=<target>,mode=max`.
  - Job `build-api`, `build-web`, `build-migrator` chạy **song song** trên GitHub Actions → thời gian build thực tế sau lần đầu chỉ khoảng **1–2 phút** thay vì 8–12 phút.
- **Image gọn nhẹ & immutable**:
  - `web` dùng Next.js `output: "standalone"` (~150–200 MB), không cần build lại theo từng môi trường vì client gọi relative `/api/v1` cùng origin qua Reverse Proxy!
  - `api` chỉ copy `dist/`, `node_modules` production (đã prune devDependencies + Prisma client generated) và `fonts-dejavu-core` (~250–300 MB).
  - `migrator` chỉ chứa `prisma` CLI + `packages/database/prisma/` (~180 MB), tách khỏi runtime container để container `api` không cần quyền chạy CLI migration hay `root`.
  - Deploy trên VPS **chỉ `docker compose pull`** image đã build sẵn theo `IMAGE_TAG=<short-sha>` (không build trên VPS → không tốn CPU/RAM VPS, deploy toàn bộ ~20–40 giây).

---

## User Review Required

> [!IMPORTANT]
> Đã cập nhật kế hoạch theo quyết định của bạn:
> - **Xóa `.github/workflows/branch-protection.yml`** (không ràng buộc nhánh PR).
> - **`deploy.yml` chạy thủ công 100% qua `workflow_dispatch`** (chọn `staging`/`production`, tùy chọn `run_seed` mặc định `false`, tùy chọn `rollback_tag`).
> - **Reverse Proxy**: Tích hợp sẵn **Caddy** (tự cấp HTTPS Let's Encrypt + ghi đè `X-Forwarded-For` chống IP spoofing) trong `docker-compose.prod.yml`, đồng thời cung cấp sẵn file override `docker-compose.host-proxy.yml` + `docker/nginx.example.conf` phòng trường hợp VPS đã chạy sẵn Nginx/Cloudflare Tunnel.

## Open Questions

- Bạn xác nhận muốn dùng **Caddy tích hợp sẵn** (mặc định trong plan) hay VPS đã có sẵn Nginx/Cloudflare Tunnel? Nếu ổn rồi bạn bấm **Proceed** (hoặc nhắn "làm đi") để mình bắt đầu triển khai luôn.

---

## Proposed Changes

### 1. Containerization (Dockerfiles & Next.js Standalone)

#### [MODIFY] [next.config.mjs](file:///D:/Documents/GitHub/BAHAU/apps/web/next.config.mjs)
- Thêm `output: "standalone"` (hoặc kích hoạt mặc định cho production build; hoạt động bình thường với `next dev` và `next start`).
- Giữ nguyên `rewrites()` với `API_URL` nội bộ (`http://api:4000` trong Docker) để các Server Component / fallback vẫn kết nối được API nội bộ.

#### [NEW] `.dockerignore`
- Loại trừ `node_modules`, `.git`, `.next`, `apps/*/dist`, `packages/*/dist`, `docs/`, `tests/`, `.agents/`, `.claude/`, `.codex/`, `.qwen/`, `.playwright-mcp/`, `Complete my task/`, `storage/`, `.env*` để build context siêu nhỏ (< 10 MB thay vì hàng trăm MB).

#### [NEW] `docker/Dockerfile`
- Multi-stage, multi-target trên `node:22-bookworm-slim`:
  - `base`: Node 22 slim + `ca-certificates`, `openssl` (libssl3 cho Prisma).
  - `deps`: copy root `package.json`, `package-lock.json` và 4 workspace `package.json` → `npm ci` với BuildKit cache mount.
  - `builder`: copy `tsconfig*.json`, `packages/`, `apps/` → `npm run db:generate` → build tuần tự `@bahau/contracts` → `@bahau/database` → `@bahau/api` → `@bahau/web`.
  - `prod-deps`: cài production dependencies gọn nhẹ + copy generated Prisma client.
  - Target **`api`**: cài thêm `fonts-dejavu-core` + `curl` (hoặc dùng `node -e fetch(...)` để khỏi cần `curl`!), tạo `/app/storage/{pki,uploads,exports}` thuộc sở hữu `node:node`, chuyển `USER node`, `EXPOSE 4000`, `HEALTHCHECK` kiểm tra `/api/v1/health` và xác nhận `data.database === "connected"`, `CMD ["node", "apps/api/dist/server.js"]`.
  - Target **`web`**: copy `apps/web/.next/standalone`, `apps/web/.next/static`, `apps/web/public` (nếu có), `USER node`, `EXPOSE 3000`, `HEALTHCHECK` kiểm tra HTTP `http://127.0.0.1:3000/login`, `CMD ["node", "apps/web/server.js"]`.
  - Target **`migrator`**: chỉ giữ Prisma CLI + `packages/database/prisma/` + `seed.ts` (khi cần seed staging), `USER node`, mặc định `CMD ["npx", "prisma", "migrate", "deploy", "--schema=packages/database/prisma/schema.prisma"]`.

---

### 2. Docker Compose (Dev & Production)

#### [MODIFY] [docker-compose.yml](file:///D:/Documents/GitHub/BAHAU/docker-compose.yml)
- Giữ nguyên trải nghiệm local dev nhẹ nhàng (`npm run docker:up` chỉ bật `postgres` như cũ), đồng thời thêm `profiles: ["full"]` cho `api` và `web` (build local) để dev có thể test cả stack Docker tại máy chỉ bằng `docker compose --profile full up --build`.

#### [NEW] `docker-compose.prod.yml`
- File Compose chuẩn production deploy lên VPS với:
  - **2 mạng cô lập**:
    - `bahau_edge` (subnet cố định, ví dụ `172.28.0.0/24` — giúp cấu hình `TRUST_PROXY=172.28.0.0/24` cực kỳ chính xác và không bao giờ phải đoán IP container!).
    - `bahau_internal` (`internal: true` — không có đường ra internet trực tiếp cho Postgres).
  - **`postgres`**: `pgvector/pgvector:pg17`, không expose port ra host, volume `postgres_data`, healthcheck `pg_isready`, `logging` xoay vòng (`json-file`, `max-size: 20m`, `max-file: 5`), `deploy.resources.limits`.
  - **`migrator`**: `image: ghcr.io/${IMAGE_PREFIX}/migrator:${IMAGE_TAG}`, `profiles: ["ops"]`, kết nối `bahau_internal`, chạy một lần qua `docker compose -f docker-compose.prod.yml run --rm migrator`.
  - **`api`**: `image: ghcr.io/${IMAGE_PREFIX}/api:${IMAGE_TAG}`, `init: true`, `restart: unless-stopped`, `read_only: false` (với `tmpfs: /tmp`), volume `bahau_storage:/app/storage`, healthcheck kiểm tra HTTP 200 + `database === "connected"`, chỉ mở trong `bahau_edge` + `bahau_internal`, không mở port host (trừ khi chọn Phương án B proxy ở host).
  - **`web`**: `image: ghcr.io/${IMAGE_PREFIX}/web:${IMAGE_TAG}`, `init: true`, `restart: unless-stopped`, `API_URL=http://api:4000`, `HOSTNAME=0.0.0.0`, healthcheck HTTP 200, chỉ mở trong `bahau_edge`.
  - **`proxy` (Caddy — theo Phương án A)** hoặc config mẫu Nginx (Phương án B): mở `80:80`, `443:443`, `443:443/udp`, volume `caddy_data` & `caddy_config`, gắn `docker/Caddyfile`.

#### [NEW] `docker/Caddyfile` (và/hoặc `docker/nginx.example.conf`)
- Reverse proxy cùng origin:
  - `/api/*` → `reverse_proxy api:4000` (ghi đè `X-Forwarded-For {remote_host}`, chặn truy cập `/metrics` từ bên ngoài internet).
  - `/*` → `reverse_proxy web:3000`.
  - Bật security headers chuẩn (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy: geolocation=(self), camera=()` — khớp yêu cầu Geolocation MVP).

#### [NEW] `.env.production.example`
- Mẫu biến môi trường production đầy đủ & đúng 100% với codebase BAHAU (`DATABASE_URL`, `POSTGRES_*`, `SESSION_SECRET`, `COOKIE_DOMAIN`, `CORS_ALLOWED_ORIGINS`, `TRUST_PROXY`, `ATTENDANCE_PUNCH_ENABLED`, `WEB_BASE_URL`, `PKI_KEYPAIR_PATH` / `PKI_PRIVATE_KEY_PEM`, `CODEX_*`, `GROQ_API_KEY`, `APP_DOMAIN`, `IMAGE_PREFIX`, `IMAGE_TAG`).

---

### 3. GitHub Actions CI/CD Workflows

#### [NEW] `.github/workflows/ci.yml` (thay thế `.github/workflows/test.yml`)
- Kích hoạt trên `pull_request` và `push` vào `dev`, `main` + `workflow_dispatch`.
- `concurrency` tự hủy run cũ trên cùng PR để tiết kiệm runner & phản hồi nhanh.
- **Job 1 — `build-and-unit`** (chạy song song):
  - Setup Node 22 + npm cache (`cache: 'npm'`).
  - `npm ci` → `npm run db:generate` → build theo thứ tự phụ thuộc (`contracts` → `database` → `api` → `web`).
  - Chạy bộ test không cần DB: `attendance-contracts-migration`, `attendance-policy-ip`, `kiosk-biometric`, `rbac-face-attendance-payroll`, `payroll`.
- **Job 2 — `integration-postgres`** (chạy song song, có `services.postgres: pgvector/pgvector:pg17`):
  - Chạy `prisma migrate deploy` trên PostgreSQL 17 thật.
  - Chạy `node tests/attendance-concurrency-db.test.mjs` và `node tests/attendance-endpoints.test.mjs` trên **PostgreSQL thật** (tự động giải quyết bài toán kiểm thử DB thật mỗi lần PR!).
- **Job 3 — `docker-validate`**:
  - Kiểm tra cú pháp `docker compose -f docker-compose.yml config` và `docker compose -f docker-compose.prod.yml config`.
  - Build kiểm thử không push (`push: false`) khi có thay đổi trong `docker/`, `Dockerfile`, `package*.json`.

#### [DELETE] `.github/workflows/test.yml`
- Gỡ bỏ workflow `cloudschool` cũ bị hỏng để tránh nhầm lẫn.

#### [DELETE] `.github/workflows/branch-protection.yml`
- Xóa bỏ theo yêu cầu (không áp ràng buộc nhánh nguồn cho PR).

#### [MODIFY] [.github/workflows/deploy.yml](file:///D:/Documents/GitHub/BAHAU/.github/workflows/deploy.yml)
- Viết lại chuẩn DevOps cho BAHAU, **chỉ kích hoạt thủ công bằng `workflow_dispatch`** (`environment`: `production` | `staging`, `run_seed`: `false` mặc định, `rollback_tag`: rỗng mặc định):
  - **Concurrency lock theo environment** (`group: deploy-${{ env }}`, `cancel-in-progress: false` để không bao giờ cắt ngang quá trình migrate DB).
  - **Job 1 — `pre-check`**: Xác định `environment` (`staging`/`production`), `image_prefix` lowercase, và nếu có `rollback_tag` thì bỏ qua bước build, đi thẳng xuống deploy rollback siêu tốc (~20 giây)!
  - **Job 2 — `build` (Matrix song song 3 target: `api`, `web`, `migrator`)**:
    - Dùng `docker/setup-buildx-action@v3` + `docker/build-push-action@v6` với `context: .`, `file: ./docker/Dockerfile`, `target: ${{ matrix.target }}`.
    - Cache độc lập từng target `cache-from: type=gha,scope=${{ matrix.target }}` & `cache-to: type=gha,scope=${{ matrix.target }},mode=max`.
    - Push tag `sha-<12chars>` (immutable) + tag theo nhánh (`staging` / `latest`).
    - (Tùy chọn) Quét lỗ hổng mức `CRITICAL` bằng Trivy (`aquasecurity/trivy-action`, soft/report hoặc fail tùy chọn).
  - **Job 3 — `deploy`** (chạy sau khi 3 image build xong, gắn GitHub `environment`):
    - Đồng bộ `docker-compose.prod.yml` và `docker/Caddyfile` (nếu chọn Phương án A) lên `${{ secrets.VPS_DEPLOY_PATH }}` qua `scp`.
    - SSH chạy script deploy an toàn (hoặc tách thành script `scripts/deploy-vps.sh` dễ đọc & kiểm thử):
      1. Đọc `PREVIOUS_IMAGE_TAG` từ `.deploy-state` (nếu có) để sẵn sàng rollback.
      2. Cập nhật `.env` an toàn (chỉ ghi đè các biến quản lý bởi CI hoặc đọc từ GitHub Environment Secrets + giữ biến cấu hình tĩnh trên VPS, `chmod 600 .env`).
      3. Login GHCR bằng `GITHUB_TOKEN` (hoặc `CR_PAT` nếu package private) + `docker compose -f docker-compose.prod.yml pull api web migrator` (retry 3 lần).
      4. Đảm bảo `postgres` đang chạy và healthy.
      5. **Backup DB tự động trước migration**: `pg_dump | gzip > backups/pre-deploy-<timestamp>-<sha>.sql.gz` (xoay vòng giữ 7 bản gần nhất).
      6. Chạy **`migrator`** (`docker compose -f docker-compose.prod.yml run --rm migrator`) — **fail-fast**, tuyệt đối không dùng `prisma db push` trên production!
      7. Nếu `run_seed == true` (chỉ cho phép ở `staging`): chạy seed.
      8. Recreate lần lượt `api` → chờ `api` healthy (`database: connected`) → recreate `web` → chờ `web` healthy → đảm bảo `proxy` chạy.
      9. Chạy smoke test nội bộ (`/api/v1/health`, kiểm tra route cũ `/api/v1/attendance/kiosk-status` trả `410`).
      10. **Auto-rollback**: Nếu bước 8 hoặc 9 thất bại và có `PREVIOUS_IMAGE_TAG`, tự động trả `IMAGE_TAG=$PREVIOUS_IMAGE_TAG` rồi `up -d api web` và thoát mã lỗi để báo đỏ trên GitHub Actions.
      11. Ghi nhận `PREVIOUS_IMAGE_TAG=$NEW_TAG`, dọn image cũ giữ lại 3 bản gần nhất (tuyệt đối không `volume prune`).

#### [NEW] `scripts/deploy-vps.sh` & `docs/devops-deployment.md`
- Tách logic deploy ra shell script chuẩn POSIX/bash có `set -euo pipefail` để dễ bảo trì, test `shellcheck`/`bash -n` và có thể chạy thủ công khi khẩn cấp.
- Tài liệu hướng dẫn chi tiết danh sách **GitHub Secrets / Environments**, thiết lập VPS lần đầu (Docker, firewall UFW chỉ mở 22/80/443, SSH deploy user), và quy trình rollback 1 click.

---

## Verification Plan

### Automated Tests
1. Kiểm tra cú pháp YAML cho toàn bộ `.github/workflows/*.yml` và cú pháp bash `bash -n scripts/deploy-vps.sh`.
2. Kiểm tra build local Next.js với `output: "standalone"`:
   - `npm run build --workspace=@bahau/contracts`
   - `npm run build --workspace=@bahau/database`
   - `npm run build --workspace=@bahau/api`
   - `npm run build --workspace=@bahau/web`
   - Xác minh thư mục `apps/web/.next/standalone/apps/web/server.js` được sinh ra hợp lệ.
3. Kiểm tra Docker / Compose (nếu Docker daemon khả dụng tại máy; nếu không sẽ chạy static validator & `docker_optimize.py` từ devops skill và ghi rõ trong walkthrough):
   - `docker compose -f docker-compose.yml config`
   - `docker compose -f docker-compose.prod.yml config`
   - `docker build --target api -f docker/Dockerfile .`
   - `docker build --target web -f docker/Dockerfile .`
   - `docker build --target migrator -f docker/Dockerfile .`
4. Chạy lại toàn bộ test hồi quy hiện có (`attendance-*`, `kiosk-biometric`, `rbac-face-attendance-payroll`, `npm run test:payroll`) để bảo đảm thay đổi `next.config.mjs` không ảnh hưởng gì.

### Manual Verification (trên GitHub & VPS)
1. Push nhánh tạo PR vào `dev` → xác nhận `ci.yml` pass cả 3 job (đặc biệt job `integration-postgres` chạy migration & concurrency test trên PostgreSQL 17 thật).
2. Khai báo GitHub Environment (`staging`, `production`) cùng danh sách Secrets theo `docs/devops-deployment.md`.
3. Chạy `deploy.yml` cho `staging` → xác nhận ảnh push lên GHCR, `pg_dump` backup tạo thành công, migration áp dụng sạch, HTTPS truy cập được, `/api/v1/health` báo `database: "connected"`, và chấm công IP+GPS nhận đúng IP thật qua reverse proxy.
4. Thử tính năng `rollback_tag` trên `staging` để xác minh quay lui không downtime DB hoạt động trong < 30 giây.
