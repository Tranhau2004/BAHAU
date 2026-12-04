# Hướng Dẫn Triển Khai & Vận Hành DevOps — BAHAU HRMS

Tài liệu này hướng dẫn cấu hình **GitHub Actions CI/CD**, thiết lập **VPS Production / Staging** bằng **Docker Compose**, và quy trình **Deploy thủ công / Rollback 1 click** cho hệ thống BAHAU HRMS.

---

## 1. Kiến Trúc Triển Khai & Lưu Ý An Toàn

```text
Internet (HTTPS 443)
  └── Reverse Proxy (Caddy tích hợp hoặc Nginx/Cloudflare Tunnel trên host)
        ├── /metrics, /api/v1/metrics*  ──▶ 403 Forbidden (chặn truy cập từ internet)
        ├── /api/v1/*                   ──▶ bahau-api:4000 (ghi đè X-Forwarded-For = remote IP thật)
        └── /api/ai-stream & /*         ──▶ bahau-web:3000 (Next.js standalone)

Mạng Docker cô lập:
  - bahau_edge     (172.28.0.0/24) : proxy ↔ api ↔ web
  - bahau_internal (internal: true): api & migrator ↔ postgres (pgvector:pg17, không ra internet)

Volumes bền vững (TUYỆT ĐỐI không chạy `docker volume prune`):
  - postgres_data : Dữ liệu PostgreSQL 17
  - bahau_storage : /app/storage (khóa ký số PKI `pki/dau-keypair.json`, `uploads/`, `exports/`)
  - caddy_data    : Chứng chỉ TLS Let's Encrypt
  - caddy_config  : Cấu hình runtime Caddy
```

### Quy tắc kỹ thuật bắt buộc
1. **Chấm công IP + Geolocation:**
   - Trình duyệt điện thoại **bắt buộc HTTPS** và header `Permissions-Policy: geolocation=(self), camera=(), microphone=()` (đã bật sẵn trong [Caddyfile](../docker/Caddyfile) và [nginx.example.conf](../docker/nginx.example.conf)).
   - **TUYỆT ĐỐI KHÔNG** đặt `TRUST_PROXY=true` hoặc `TRUST_PROXY=*` (backend áp dụng cơ chế fail-closed và `scripts/deploy-vps.sh` sẽ từ chối deploy).
   - Khi dùng Caddy tích hợp (`docker-compose.prod.yml`): đặt `TRUST_PROXY=172.28.0.0/24`.
   - Khi dùng Nginx / Cloudflare Tunnel trên host (`docker-compose.host-proxy.yml`): đặt `TRUST_PROXY=loopback,172.28.0.0/24` (hoặc IP/CIDR chính xác của proxy).
2. **Route `/api/ai-stream`:** Thuộc Next.js App Router (`apps/web`), nên proxy chỉ chuyển `/api/v1/*` về Express (`api:4000`), còn `/api/ai-stream` giữ nguyên đi vào `web:3000`.
3. **Healthcheck API:** Endpoint `/api/v1/health/readiness` vẫn trả `200` khi DB mất kết nối (Zero-Crash fallback). Vì vậy container healthcheck và smoke test bắt buộc kiểm tra `/api/v1/health` với `data.database === "connected"`.
4. **Font PDF tiếng Việt:** Target `api` trong [Dockerfile](../docker/Dockerfile) đã cài sẵn `fonts-dejavu-core` cho `payslip-pdf.builder.ts`.

---

## 2. Thiết Lập GitHub Environments & Secrets

Vào **GitHub Repository → Settings → Environments**, tạo 2 environment:
- `staging`
- `production` *(khuyến nghị bật Required Reviewers cho `production`)*

Khai báo **Environment Secrets** tương ứng cho từng môi trường:

### 2.1 Kết nối VPS & Container Registry (Bắt buộc)

| Secret | Mô tả | Ví dụ |
|---|---|---|
| `VPS_HOST` | IP hoặc hostname VPS | `203.0.113.10` |
| `VPS_USER` | Tài khoản SSH (thuộc nhóm `docker`, không cần `root`) | `deploy` |
| `VPS_SSH_KEY` | Private key SSH (OpenSSH PEM) cho `VPS_USER` | `-----BEGIN OPENSSH PRIVATE KEY-----...` |
| `VPS_PORT` | Cổng SSH (mặc định `22` nếu bỏ trống) | `22` |
| `VPS_DEPLOY_PATH` | Thư mục triển khai trên VPS | `/opt/bahau` |
| `CR_PAT` | Personal Access Token có quyền `read:packages` để VPS pull image từ GHCR (bắt buộc nếu package private; có thể bỏ trống nếu package public) | `ghp_...` |

### 2.2 Cơ sở dữ liệu & Bảo mật lõi (Bắt buộc)

| Secret | Mô tả | Ví dụ |
|---|---|---|
| `POSTGRES_USER` | Tài khoản PostgreSQL | `bahau_admin` |
| `POSTGRES_PASSWORD` | Mật khẩu mạnh ngẫu nhiên (`openssl rand -base64 24`) | *(giá trị mật)* |
| `POSTGRES_DB` | Tên database | `bahau_hrms` |
| `SESSION_SECRET` | Khóa ký phiên 64 ký tự hex (`openssl rand -hex 32`) | *(giá trị mật)* |

### 2.3 Tên miền, CORS, Cookie & Reverse Proxy (Bắt buộc)

| Secret | Mô tả | Ví dụ |
|---|---|---|
| `APP_DOMAIN` | Tên miền cấp TLS tự động cho Caddy (đặt `:80` chỉ khi test HTTP nội bộ) | `hrms.dau.edu.vn` |
| `WEB_BASE_URL` | URL gốc phía web | `https://hrms.dau.edu.vn` |
| `CORS_ALLOWED_ORIGINS` | Danh sách origin hợp lệ, phân cách bằng dấu phẩy | `https://hrms.dau.edu.vn` |
| `COOKIE_DOMAIN` | Domain cookie phiên (để trống nếu muốn host-only cookie) | `hrms.dau.edu.vn` |
| `TRUST_PROXY` | Dải IP/CIDR proxy tin cậy (**cấm** `true` hoặc `*`) | `172.28.0.0/24` |

### 2.4 Chấm công IP + Geolocation & Tích hợp tùy chọn

| Secret | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `ATTENDANCE_PUNCH_ENABLED` | Tùy chọn | `true` | Đặt `false` để tạm dừng chấm công tự động khi sự cố (API cũ vẫn trả `410`) |
| `ATTENDANCE_PUNCH_RATE_LIMIT_PER_USER_PER_MIN` | Tùy chọn | `20` | Hạn mức theo tài khoản/phút |
| `ATTENDANCE_PUNCH_RATE_LIMIT_PER_IP_PER_MIN` | Tùy chọn | `600` | Hạn mức theo IP NAT trường/phút |
| `ATTENDANCE_DEFAULT_MAX_ACCURACY_METERS` | Tùy chọn | `50` | Sai số GPS tối đa mặc định (mét) |
| `ATTENDANCE_DEFAULT_MAX_LOCATION_AGE_SECONDS` | Tùy chọn | `30` | Tuổi mẫu GPS tối đa (giây) |
| `ATTENDANCE_DEFAULT_MAX_CLOCK_SKEW_SECONDS` | Tùy chọn | `60` | Ngưỡng lệch đồng hồ client (giây) |
| `ATTENDANCE_EVIDENCE_RETENTION_DAYS` | Tùy chọn | `90` | Số ngày lưu tọa độ/IP chi tiết |
| `PKI_PRIVATE_KEY_PEM` / `PKI_PUBLIC_KEY_PEM` | Tùy chọn | *(trống)* | Khóa ký số PEM ghi đè; nếu để trống hệ thống tự sinh & lưu bền vững trong volume `bahau_storage` |
| `CODEX_API_KEY` / `CODEX_BASE_URL` / `GROQ_API_KEY` | Tùy chọn | *(trống)* | Cấu hình nhà cung cấp AI |
| `ALLOWED_AI_HOSTS` / `BAHAU_AI_LOG_PATH` | Tùy chọn | *(trống)* | Whitelist host SSRF & đường dẫn log AI |

> **Lưu ý:** Mọi biến tùy chọn để trống sẽ không ghi đè các giá trị bạn đã cấu hình tĩnh trực tiếp trong `/opt/bahau/.env` trên VPS.

---

## 3. Thiết Lập VPS Lần Đầu (Ubuntu 22.04 / 24.04)

### 3.1 Cài đặt Docker Engine & Docker Compose plugin

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg ufw

# Cài Docker chính chủ
curl -fsSL https://get.docker.com | sudo sh

# Tạo user deploy không dùng root
sudo useradd -m -s /bin/bash deploy
sudo usermod -aG docker deploy

# Tạo thư mục triển khai
sudo mkdir -p /opt/bahau/docker /opt/bahau/scripts /opt/bahau/backups
sudo chown -R deploy:deploy /opt/bahau
```

### 3.2 Cấu hình SSH key cho GitHub Actions

```bash
sudo -u deploy mkdir -p /home/deploy/.ssh
sudo -u deploy chmod 700 /home/deploy/.ssh
# Dán public key tương ứng với secret VPS_SSH_KEY vào authorized_keys
sudo -u deploy nano /home/deploy/.ssh/authorized_keys
sudo -u deploy chmod 600 /home/deploy/.ssh/authorized_keys
```

### 3.3 Cấu hình Firewall (UFW)

Chỉ mở cổng SSH (`22`), HTTP (`80` cho ACME/redirect) và HTTPS (`443`). **Không bao giờ** mở cổng `4000` (API), `3000` (Web) hay `5432` (PostgreSQL) ra internet:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
sudo ufw status verbose
```

### 3.4 Trỏ DNS & Chọn chế độ Reverse Proxy
- Trỏ bản ghi DNS `A` (và `AAAA` nếu có IPv6) của `APP_DOMAIN` về IP công cộng VPS.
- **Chế độ mặc định (Caddy tích hợp):** Không cần cài thêm Nginx trên host; Caddy tự xin và gia hạn chứng chỉ TLS Let's Encrypt.
- **Chế độ Host Proxy (VPS đã có Nginx / Cloudflare Tunnel):** Copy mẫu [docker/nginx.example.conf](../docker/nginx.example.conf) vào `/etc/nginx/sites-available/bahau.conf`, cấp chứng chỉ bằng Certbot, và tick chọn `use_host_proxy = true` khi chạy workflow deploy.

### 3.5 Khởi tạo Database lần đầu trên VPS hoàn toàn mới

> **Quan trọng:** Thư mục `packages/database/prisma/migrations/` hiện bắt đầu từ migration bổ sung `20261203090000_attendance_ip_location_policy` (tạo 5 bảng chấm công IP/GPS và backfill RBAC lên 36 bảng lõi).
> - **Database đã có lịch sử Prisma Migrate**: workflow `Deploy to VPS (Manual)` áp dụng các migration còn chờ.
> - **Database đã có bảng lõi và chưa có lịch sử Prisma Migrate**: thực hiện bước 2 để ghi nhận migration đầu tiên, rồi chạy bước 3.
> - **Nếu VPS hoàn toàn mới (PostgreSQL trống 100%, chưa có bảng nào):** chạy bước khởi tạo nền **một lần duy nhất** trước lần deploy đầu tiên:
>
> ```bash
> cd /opt/bahau
> # 1. Khởi động postgres và đẩy 36 bảng lõi một lần duy nhất trên DB trống
> docker compose -f docker-compose.prod.yml up -d postgres
> docker compose -f docker-compose.prod.yml --profile ops run --rm migrator \
>   npx prisma db push --skip-generate --schema=packages/database/prisma/schema.prisma
> # 2. Áp dụng migration bổ sung đầu tiên rồi ghi nhận làm baseline
> docker compose -f docker-compose.prod.yml --profile ops run --rm migrator \
>   npx prisma db execute --schema=packages/database/prisma/schema.prisma \
>   --file=packages/database/prisma/migrations/20261203090000_attendance_ip_location_policy/migration.sql
> docker compose -f docker-compose.prod.yml --profile ops run --rm migrator \
>   npx prisma migrate resolve --schema=packages/database/prisma/schema.prisma \
>   --applied 20261203090000_attendance_ip_location_policy
> # 3. Áp dụng các migration còn lại
> docker compose -f docker-compose.prod.yml --profile ops run --rm migrator
> # 4. (Tùy chọn cho staging/môi trường khởi tạo mới) Seed dữ liệu ban đầu
> docker compose -f docker-compose.prod.yml --profile ops run --rm migrator npm run db:seed
> ```
>
> Từ lần deploy thứ 2 trở đi, **tuyệt đối không chạy `prisma db push`** — mọi thay đổi schema đều đi qua `prisma migrate deploy` trong `scripts/deploy-vps.sh`.

---

## 4. Quy Trình CI/CD Hàng Ngày

### 4.1 CI Tự Động (`.github/workflows/ci.yml`)

Tự động chạy trên mọi `push` và `pull_request` vào `dev` / `main` với 3 job song song:
1. **`build-and-unit`**: Build theo thứ tự `@bahau/contracts` → `@bahau/database` → `@bahau/api` → `@bahau/web`, xác minh tồn tại `apps/web/.next/standalone/apps/web/server.js`, và chạy 5 bộ kiểm thử unit/contract/policy/kiosk/payroll.
2. **`integration-postgres`**: Khởi chạy container **PostgreSQL 17 thật** (`pgvector/pgvector:pg17`), áp dụng schema + `prisma migrate deploy`, chạy `tests/attendance-concurrency-db.test.mjs` và `tests/attendance-endpoints.test.mjs`.
3. **`docker-validate`**: Kiểm tra cú pháp toàn bộ `docker-compose*.yml` và `bash -n scripts/deploy-vps.sh`.

### 4.2 Deploy Thủ Công (`.github/workflows/deploy.yml`)

Deploy **100% thủ công** (không tự động đẩy lên server khi merge):
1. Vào **GitHub → Actions → Deploy to VPS (Manual) → Run workflow**.
2. Chọn nhánh muốn triển khai và điền tham số:
   - `environment`: `staging` hoặc `production`
   - `run_seed`: `false` *(mặc định; chỉ cho phép `true` trên `staging` — workflow và script đều chặn cứng nếu bật trên `production`)*
   - `rollback_tag`: để trống cho bản phát hành mới
   - `use_host_proxy`: `false` *(dùng Caddy tích hợp)* hoặc `true` *(dùng Nginx/Tunnel trên host)*
3. Quy trình tự động trên VPS ([scripts/deploy-vps.sh](../scripts/deploy-vps.sh)):
   - Ghi/gộp `.env` (`chmod 600`) và kiểm tra `TRUST_PROXY` không phải `true`/`*`.
   - Pull 3 image bất biến `sha-<12chars>` (`api`, `web`, `migrator`) với retry 3 lần.
   - Chụp backup `pg_dump` nén tại `backups/pre-deploy-<timestamp>-<tag>.sql.gz` (giữ 7 bản gần nhất).
   - Chạy `migrator` (`prisma migrate deploy`) — **fail-fast** trước khi chạm vào `api`/`web`.
   - Recreate lần lượt `api` → chờ `healthy` → recreate `web` → chờ `healthy` → giữ/bật `proxy`.
   - Smoke check nội bộ: `/api/v1/health` trả `database === "connected"`, `/api/v1/attendance/kiosk-status` trả `410 ENDPOINT_RETIRED`, web `/login` trả HTTP `200`.
   - Nếu bất kỳ bước rollout hoặc smoke check nào lỗi → **tự động rollback** `api` và `web` về `PREVIOUS_IMAGE_TAG` đọc từ `.deploy-state`.

---

## 5. Quy Trình Rollback 1 Click & Khôi Phục Khẩn Cấp

### 5.1 Rollback 1 click qua GitHub Actions (~20–40 giây)

1. Xem lại tag phát hành ổn định trước đó (dạng `sha-a1b2c3d4e5f6`) từ lịch sử run của **Deploy to VPS (Manual)** hoặc file `/opt/bahau/.deploy-state` trên VPS.
2. Vào **Actions → Deploy to VPS (Manual) → Run workflow**:
   - `environment`: `production` (hoặc `staging`)
   - `rollback_tag`: `sha-<12chars cũ>`
3. Workflow sẽ **bỏ qua hoàn toàn bước build**, pull ngay image tag cũ từ GHCR và đưa `api`/`web` quay lại bản ổn định.

### 5.2 Rollback trực tiếp trên VPS khi không truy cập được GitHub

```bash
cd /opt/bahau
cat .deploy-state  # Xem tag hiện tại / lịch sử

IMAGE_TAG="sha-<tag_on_dinh_truoc_do>" \
DEPLOY_ENV="production" \
bash scripts/deploy-vps.sh
```

### 5.3 Khôi phục bản sao lưu PostgreSQL (chỉ khi cần)

```bash
cd /opt/bahau
ls -lh backups/pre-deploy-*.sql.gz

# Dừng API để tránh ghi song song trong lúc restore
docker compose -f docker-compose.prod.yml stop api web

# Khôi phục từ file backup mong muốn
gunzip -c backups/pre-deploy-<timestamp>-<tag>.sql.gz \
  | docker compose -f docker-compose.prod.yml exec -T postgres \
    psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"

# Khởi động lại dịch vụ
docker compose -f docker-compose.prod.yml up -d api web
```

---

## 6. Kiểm Thử Full-Stack Docker Cục Bộ (Local Dev)

- Chạy riêng PostgreSQL cho phát triển hằng ngày (không đổi so với trước):
  ```bash
  npm run docker:up
  ```
- Chạy kiểm thử toàn bộ stack (`postgres` + `migrator` + `api` + `web` build local):
  ```bash
  docker compose --profile full up --build
  ```
