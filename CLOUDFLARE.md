# Cloudflare 배포 (kj-news)

OpenNext(@opennextjs/cloudflare) 기반. 데이터는 D1(`DB`), 이미지는 R2(`MEDIA`, 버킷 `kj-news-media`)를 쓴다.

## 최초 준비 (Cloudflare 로그인 필요)
```bash
npx wrangler login
npx wrangler d1 create kj-news            # 출력된 database_id를 wrangler.jsonc에 입력
npx wrangler r2 bucket create kj-news-media
npx wrangler d1 migrations apply kj-news --remote
# 비밀값
for k in AUTH_SECRET CRON_SECRET NEXT_PUBLIC_SITE_URL ZOHO_SMTP_HOST ZOHO_SMTP_PORT \
  ZOHO_SMTP_USER ZOHO_SMTP_PASS NF_API_URL NF_API_KEY; do npx wrangler secret put $k; done
```
`AUTH_SECRET`은 임의의 긴 문자열(예: `openssl rand -hex 32`).

## 관리자 계정
```bash
ADMIN_EMAIL=아이디@kjtimes.co.kr ADMIN_PASSWORD='...' ADMIN_NAME='이름' node scripts/create-admin.mjs > admin.sql
npx wrangler d1 execute kj-news --remote --file admin.sql
```
로그인 화면의 아이디는 `아이디@kjtimes.co.kr` 형태로 변환되어 조회된다.

## 기존 Supabase 데이터 이전 (1회)
```bash
export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
node scripts/migrate-from-supabase.mjs db    ./export     # data.sql 생성(읽기 전용)
node scripts/migrate-from-supabase.mjs media ./export     # 이미지 내려받기
npx wrangler d1 execute kj-news --remote --file export/data.sql
node scripts/upload-media.mjs ./export --remote           # R2 업로드
```
이미지 주소는 `https://www.kjtimes.co.kr/media/<경로>`로 바뀌며, `/media/*` 라우트가 R2에서 내려준다.

## 배포·미리보기
```bash
npm run deploy      # opennextjs-cloudflare build && deploy
npm run preview     # 로컬 workerd 미리보기 (.dev.vars 사용, 로컬 D1/R2)
npx wrangler d1 migrations apply kj-news --local   # 미리보기 전 로컬 DB 준비
```

## 참고
- Cron(`0 21 * * *` UTC)은 `cloudflare/worker.ts`가 `/api/cron/publish-scheduled`를 호출한다.
- ISR 캐시는 R2(`kj-news-opennext-cache`).
## 무료 플랜 한도 대응
- CPU 10ms/요청: 비밀번호 해시는 PBKDF2 20,000회(≈2ms)로 낮추고, 비밀번호는 12자 이상을 요구하며, 15분 내 5회 실패 시 해시 계산 전에 차단한다(`login_attempts`).
- 요청·D1 읽기: 공개 페이지는 300초 ISR(R2 캐시), 관리자 수정 시 `/api/revalidate`로 즉시 갱신. `/media/*`는 Cache API + 1년 immutable.
- 이미지 변환(월 5,000건): `next.config.ts`에서 `deviceSizes`·`imageSizes`를 4종으로 줄이고 `minimumCacheTTL`을 1년으로 설정.
- 번들: `@vercel/analytics`·`pg` 제거. 배포 크기 gzip 약 2.7MB(한도 3MB).
- 번들 gzip 약 2.97MB: 무료 플랜 한도(3MB)에 근접.
