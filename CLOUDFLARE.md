# Cloudflare Workers 배포 가이드 (kj-news)

OpenNext(@opennextjs/cloudflare) 기반. Vercel에서 이전.

## 1회 준비 (Cloudflare 로그인 필요)
```bash
npx wrangler login
# (KV 네임스페이스는 첫 deploy 때 wrangler가 자동 생성)
# 비밀값 (값은 Vercel 환경변수와 동일)
for k in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY \
  NEXT_PUBLIC_SITE_URL CRON_SECRET ZOHO_SMTP_HOST ZOHO_SMTP_PORT ZOHO_SMTP_USER ZOHO_SMTP_PASS \
  NF_API_URL NF_API_KEY; do npx wrangler secret put $k; done
```
`NEXT_PUBLIC_*`는 빌드 시점에 인라인되므로 배포 전 `.env.local`(또는 CI 환경변수)에 있어야 한다.

## 배포
```bash
npm run deploy      # opennextjs-cloudflare build && deploy
npm run preview     # 로컬 workerd 미리보기 (.dev.vars 사용)
```

## 도메인 전환 (kjtimes.co.kr)
1. Cloudflare에 존 추가 → 안내된 네임서버로 레지스트라에서 변경(현재 Vercel DNS).
2. 기존 DNS 레코드(MX/TXT 등 메일 포함) 그대로 복제 후 전환.
3. Workers → kj-news → Custom Domains에 kjtimes.co.kr, www 추가.

## 변경 사항
- `export const runtime = "edge"` 제거(icon/apple-icon/opengraph-image): Workers 미지원.
- `cloudflare/worker.ts`: fetch + Cron(`0 21 * * *` UTC → `/api/cron/publish-scheduled`).
- ISR 캐시는 KV(NEXT_INC_CACHE_KV, 자동 생성). R2로 바꾸려면 open-next.config.ts와 wrangler.jsonc 참고. Next 16 `proxy.ts`(Node 미들웨어)는 OpenNext에서 experimental.
- 번들 gzip 약 2.97MB: 무료 플랜 한도(3MB)에 근접, 유료 플랜 권장.
- `/api/articles/[id]/view`의 인메모리 rate-limit은 isolate별이라 효과가 약함.

## 현재 상태 (2026-12-02)
- 배포 완료, 커스텀 도메인 kjtimes.co.kr / www.kjtimes.co.kr 연결(Cloudflare 존 Active, 가비아 네임서버 변경 완료).
- ISR 캐시는 R2(kj-news-opennext-cache). 비밀값 11개는 wrangler secret으로 등록.
- 메일(Zoho MX/SPF/DKIM) 레코드 유지. Vercel용 A/CNAME 삭제.
- 남은 선택: Vercel 프로젝트(kj-news, 일시정지 상태) 삭제 여부, 쓰지 않는 KV 네임스페이스 kj-news-cache 삭제.
