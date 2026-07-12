# kith-kin

친구들의 **가족 구성원 정보를 함께 조회·업데이트**하는 serverless 웹앱.
순수 HTML(PWA) + Vercel Serverless Functions + PostgreSQL.

> kith and kin = 친구(kith)와 가족(kin)

## 구성

```
kith-kin/
├─ index.html          # 단일 페이지 UI (PWA)
├─ api/
│  ├─ auth/
│  │  ├─ kakao/start.js    # GET 카카오 authorize 로 302 (state 서명 쿠키)
│  │  ├─ kakao/callback.js # GET code→token→user, 등록자면 세션·아니면 초대대기
│  │  └─ invite.js         # POST 초대코드 검증 → app_user 등록 → 세션 발급
│  ├─ me.js            # GET 현재 세션 { kakao_id, nickname }
│  ├─ logout.js        # POST 세션 만료
│  ├─ families.js      # 가정 CRUD (/api/families)
│  ├─ members.js       # 가족 구성원 CRUD (/api/members)
│  ├─ photo.js         # 프로필 사진 업로드/스트리밍/삭제 (BYTEA)
│  └─ _lib/
│     ├─ db.js         # pg Pool + ensureSchema (멱등 테이블 생성)
│     ├─ auth.js       # HMAC 서명 쿠키 세션 + OAuth state·초대토큰·초대코드 검증
│     ├─ kakao.js      # 카카오 OAuth (authorize URL·토큰교환·유저조회, fetch 주입식)
│     └─ photo-util.js # 사진 mime/크기 검증 (순수 로직)
├─ sql/schema.sql      # PostgreSQL DDL (ensureSchema와 동일)
├─ test/               # node:test 유닛 테스트 (DB 불필요)
├─ vercel.json
├─ package.json
└─ .env.example
```

## 아키텍처 결정

| 항목 | 선택 | 비고 |
|------|------|------|
| DB | PostgreSQL 16 (`pg`) | **격리 수준4** — kanban VM 위 전용 컨테이너 `kithkin-pg`(:55952). db·role 은 컨테이너 env 로 자동 생성 |
| 스키마 | 앱 `ensureSchema()` 멱등 생성 | 배포 시 advisory lock으로 콜드스타트 경합 방지 |
| 인증 | **카카오 OAuth + 초대코드 자동등록** → HttpOnly 쿠키 세션 | 무상태 HMAC 서명(`SESSION_SECRET`), 세션 payload `{ kakao_id, nickname }`, DB 세션테이블 없음. 등록 사용자만 `app_user` 에 보관 (`feature/kakao-login`) |
| 사진 | PostgreSQL **BYTEA** | 조회는 `GET /api/photo?memberId=` 스트리밍, JSON엔 미포함 |
| 소유권 | family `owner_kakao_id`(생성자 kakao_id) | **생성자만 수정/삭제/사진변경** 가능. 값이 없는 레거시 행은 누구나 편집(grandfather). 구성원은 소속 family의 owner 상속. 서버(`api/_lib/ownership.js`)가 최종 게이트, 프론트는 UI 숨김만 |
| 프론트 | 순수 HTML + fetch (PWA) | 빌드 도구 없음 |

## 환경변수

`.env.example` 참고 (Vercel 프로젝트 설정 또는 로컬 `.env.local`):

- `DATABASE_URL` — `postgresql://kithkin_app:<PW>@168.107.55.149:55952/kithkin`
  (전용 VM `kithkin-db` 위 `kithkin-pg` 컨테이너, 격리 수준4)
- `SESSION_SECRET` — 세션 쿠키 HMAC 서명 시크릿 (긴 랜덤 문자열, OAuth state·초대토큰 서명에도 재사용)
- `KAKAO_REST_API_KEY` — 카카오 앱 REST API 키
- `KAKAO_CLIENT_SECRET` — 카카오 앱 Client Secret (사용함으로 설정 시 필수)
- `KAKAO_REDIRECT_URI` — 예 `https://kith-kin-theta.vercel.app/api/auth/kakao/callback` (카카오 콘솔에 등록)
- `INVITE_CODE` — 신규 사용자 자동등록 게이트 코드
- ~~`APP_PASSWORD`~~ — 공유 비밀번호 로그인은 `feature/kakao-login` 에서 제거됨(deprecated)

> **실 배포 DB = 전용 VM `kithkin-db`(168.107.55.149:55952), cloud-init 자동 셋업.**
> VM 부팅 시 cloud-init user_data 가 Docker 설치 + `kithkin-pg`(postgres:16, db·role
> 자동 생성) 기동 + iptables 55952 개방을 SSH-free 로 수행한다. 네트워킹은 **전용
> NSG(`kithkin-nsg`)로 55952 개방**하고 공유 Security List 는 무수정. 자세한 런북:
> `docs/DB-PROVISION.md`. (kanban VM 위 컨테이너 방식은 대안으로 문서에 보관.)

## 로컬 실행 / 테스트

```bash
npm install
npm test           # node --test (DB 불필요, 유닛 테스트만)
npm run dev        # vercel dev — http://localhost:3000 (실 DB 필요)
```

## 배포 (GitHub → Vercel, push-to-deploy)

소스는 GitHub(`sanhoethanjung/kith-kin`)에서 관리하고 Vercel에 연결한다.

1. **DB 프로비저닝(최초 1회)** — `docs/DB-PROVISION.md` 런북으로 kanban VM 위에
   전용 `kithkin-pg` 컨테이너(:55952) 기동(env 가 db·role 자동 생성) +
   전용 NSG(`kithkin-nsg`)로 55952 개방.
2. **Vercel 프로젝트 연결** — Vercel에서 이 GitHub repo를 import.
3. **환경변수 등록**(Vercel 프로젝트 Settings → Environment Variables):
   `DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`.
4. **배포**:
   - `main` push → **Production** 자동 배포
   - PR/브랜치 → **Preview** URL 자동 생성
   - 최초 배포 시 앱의 `ensureSchema()`가 `family`/`family_member` 테이블을 자동 생성한다.

CLI로 직접 배포하려면:
```bash
npm i -g vercel
vercel          # 프리뷰
vercel --prod   # 프로덕션
```

> 세션 쿠키가 `Secure`라 **HTTPS(또는 localhost)** 에서만 전송된다. Vercel 배포는 HTTPS라 정상.

## PWA 설치

배포된 HTTPS URL을 모바일/데스크톱 브라우저로 열고 "홈 화면에 추가"/"앱 설치"를 선택하면
독립 실행 앱으로 설치된다(오프라인 앱 셸 지원, 데이터는 네트워크 필요). manifest·service worker 포함.
(iOS는 apple-touch-icon PNG 미포함이라 홈 아이콘이 스냅샷으로 폴백될 수 있음 — 후속 개선 대상.)

## API

| Method | Path | 설명 |
|--------|------|------|
| GET | `/api/auth/kakao/start` | 카카오 authorize 로 302 (state 서명 쿠키 발급) |
| GET | `/api/auth/kakao/callback` | `?code=&state=` → 등록자면 세션·미등록이면 `/?invite=1` 로 302 |
| POST | `/api/auth/invite` | `{ code }` + pending 쿠키 → 초대코드 일치 시 등록·세션 발급 |
| GET | `/api/me` | 현재 세션 `{ kakao_id, nickname }` (미로그인 401) |
| POST | `/api/logout` | 세션 만료 |
| GET | `/api/families` (`?q=`) | 가정 목록/검색 (이름·메모·구성원 이름·관계) |
| GET | `/api/families?id=` | 가정 단건 |
| POST/PUT/DELETE | `/api/families(?id=)` | 가정 생성/수정/삭제 |
| GET | `/api/members?familyId=` | 구성원 목록 |
| GET | `/api/members?id=` | 구성원 단건 |
| POST/PUT/DELETE | `/api/members(?id=)` | 구성원 생성/수정/삭제 |
| POST | `/api/photo?memberId=` | 사진 업로드/교체 (`{ mime, dataBase64 }`) |
| GET | `/api/photo?memberId=` | 사진 바이너리 스트리밍 (ETag/304) |
| DELETE | `/api/photo?memberId=` | 사진 삭제 |

로그인 이후 모든 요청은 브라우저가 자동 첨부하는 `kk_session` 쿠키로 인증된다
(사진 `<img src>` 포함). 별도 토큰 헤더 불필요.
