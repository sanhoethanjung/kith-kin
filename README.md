# kith-kin

친구들의 **가족정보를 관리·업데이트**하는 serverless 웹앱.
순수 HTML 단일 페이지 + Vercel Serverless Functions + Oracle DB.

> kith and kin = 친구(kith)와 가족(kin)

## 구성

```
kith-kin/
├─ index.html          # 단일 페이지 UI (로그인 · 목록 · 추가/수정/삭제)
├─ api/
│  ├─ families.js      # CRUD 서버리스 함수 (/api/families)
│  └─ _lib/
│     ├─ db.js         # node-oracledb Thin 모드 커넥션 풀
│     └─ auth.js       # 공유 비밀번호 인증
├─ sql/schema.sql      # Oracle 테이블 DDL
├─ vercel.json
├─ package.json
└─ .env.example
```

## 아키텍처 결정 (기본값)

| 항목 | 선택 | 비고 |
|------|------|------|
| Oracle 접속 | `node-oracledb` **Thin 모드** | Oracle Client 설치 불필요 → 서버리스 최적. Autonomous DB TLS 접속 문자열 그대로 사용 |
| 인증 | 공유 비밀번호 1개 (`APP_PASSWORD`) | 소규모 친구 그룹용. 수정자 이름만 별도 기록 |
| 프론트 | 순수 HTML + fetch | 빌드 도구 없음 |

## 1. DB 준비

Oracle에 접속해 테이블 생성:

```sql
@sql/schema.sql
```

- **Autonomous DB**: OCI 콘솔 > DB Connection > *TLS authentication* 을 **TLS** 로 설정하면
  지갑(wallet) 없이 접속 가능한 Connection String을 얻을 수 있습니다. Thin 모드는 이 방식이 가장 간단합니다.
- **온프렘/일반 Oracle**: `host:1521/service_name` 형식. Vercel에서 인터넷으로 접근 가능해야 합니다.
  방화벽 뒤에 있다면 별도 API 게이트웨이/터널이 필요합니다.

## 2. 환경변수

`.env.example` 참고. Vercel 대시보드 또는 CLI로 등록:

```bash
vercel env add ORACLE_USER
vercel env add ORACLE_PASSWORD
vercel env add ORACLE_CONNECT_STRING
vercel env add APP_PASSWORD
```

## 3. 로컬 실행

```bash
npm install
npm run dev        # vercel dev — http://localhost:3000
```

로컬은 `.env.local` 파일에서 환경변수를 읽습니다 (`.env.example` 복사).

## 4. 배포

```bash
npm i -g vercel     # 최초 1회
vercel              # 프리뷰 배포
vercel --prod       # 프로덕션 배포
```

## API

| Method | Path | 설명 |
|--------|------|------|
| GET | `/api/families` | 목록 (`?q=검색어`) |
| GET | `/api/families?id=1` | 단건 |
| POST | `/api/families` | 생성 |
| PUT | `/api/families?id=1` | 수정 |
| DELETE | `/api/families?id=1` | 삭제 |

모든 요청에 `Authorization: Bearer <APP_PASSWORD>` 헤더 필요.

## 다음에 바꿀 수 있는 것

- **인증 강화**: 공유 비밀번호 → 개인 로그인(구글 OAuth 등)으로 교체 시 `api/_lib/auth.js` 만 수정.
- **가족 구성원 정규화**: 현재 단일 테이블(자녀=텍스트). 별도 `members` 테이블로 분리 가능.
- **온프렘 Oracle**: Vercel 직접 접근 불가 시 사내 API 게이트웨이 경유로 `api/_lib/db.js` 교체.
