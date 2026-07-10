# 검증 체크리스트 (VERIFY)

kith-kin은 로컬 WSL에서 실 DB(전용 kithkin-pg 컨테이너 :55952) 직접 접속이 Zscaler로 차단되므로,
**통합/e2e 검증은 배포된 환경(HTTPS)에서 수동**으로 수행한다. 자동 유닛 테스트는 DB 없이 돈다.

## 1. 자동 테스트 (DB 불필요)

```bash
npm install
npm test        # node --test
```
커버리지:
- `test/auth.test.js` — 세션 서명 라운드트립, 변조 쿠키 거부, 만료 거부, 잘못된 구조 거부, `verifyPassword`, `clearSession`.
- `test/photo.test.js` — mime 화이트리스트(jpeg/png/webp), 3MB 크기 가드, 빈 데이터 거부.

기대 결과: **12 pass / 0 fail**. (프론트 인라인 JS는 `node --check`로 문법 검증됨.)

## 2. 배포 전 준비 (1회)

- [ ] `docs/DB-PROVISION.md`로 전용 `kithkin-pg` 컨테이너(:55952) 기동(env가 db·role 자동 생성) + NSG(`kithkin-nsg`) 55952 개방.
- [ ] Vercel 프로젝트에 GitHub repo 연결.
- [ ] env 3종 등록: `DATABASE_URL`(kithkin_app@kithkin), `APP_PASSWORD`, `SESSION_SECRET`(긴 랜덤).
- [ ] `main` push → Production 배포 완료. 첫 요청 시 `ensureSchema()`가 테이블 생성.

## 3. 배포 후 e2e (프로덕션/프리뷰 HTTPS URL)

### 인증
- [ ] 로그인 화면 표시. 틀린 비밀번호 → 거부 메시지(401).
- [ ] 올바른 `APP_PASSWORD` + 이름 → 앱 진입, 헤더에 이름 표시.
- [ ] 새로고침해도 세션 유지(쿠키). 로그아웃 → 로그인 화면 복귀.
- [ ] 로그아웃 상태에서 `/api/families` 직접 호출 → `401`.

### 가정(family)
- [ ] 추가(friend_name 필수) → 목록에 표시.
- [ ] 수정/삭제(삭제 시 구성원 CASCADE 확인).
- [ ] 검색: 친구 이름·메모뿐 아니라 **구성원 이름/관계**로도 매칭되는지(FR-3).

### 구성원(family_member)
- [ ] 가정 펼치기 → 구성원 목록.
- [ ] 추가: 관계 6종(본인/배우자/자녀/부모/형제자매/기타) select, 생일(date), 메모.
- [ ] 잘못된 관계/생일 형식 → 서버 400(정상 방어).
- [ ] 수정/삭제. 쓰기 후 소속 가정 `updated_by/at` 갱신(가정 목록 새로고침 시 반영).

### 사진(BYTEA)
- [ ] 큰 이미지 업로드 → 클라 리사이즈(≤1024px) 후 저장, 아바타 표시.
- [ ] 사진 교체 → `<img>`가 `?v=photo_updated_at`로 갱신(캐시버스팅).
- [ ] 비이미지/HEIC → jpeg 변환 또는 거부. 3MB 초과 → 400.
- [ ] 사진 삭제 → 플레이스홀더(이니셜)로 복귀.

### 생일 D-day
- [ ] 각 구성원에 "오늘🎂"/"D-N" 배지. ≤14일 임박 강조.
- [ ] "🎂 임박순" 토글 → 다가오는 생일 순 정렬.

### PWA
- [ ] `manifest.webmanifest` 로드(devtools Application). 설치 프롬프트/"홈 화면에 추가" 동작.
- [ ] 설치 후 standalone 실행.
- [ ] 오프라인: 앱 셸(로그인/레이아웃) 로드됨. `/api/*`는 네트워크 필요(캐시 안 됨) → 오프라인 시 데이터 에러.

## 4. 알려진 한계 / 후속
- iOS 홈 아이콘: apple-touch-icon PNG 미포함 → 스냅샷 폴백(후속: PNG 아이콘 추가).
- 변경 이력·생일 푸시 알림·CSV: v1 범위 밖(백로그).
- `kithkin_app` 권한 축소(최소권한 role): 회사망 밖 접근 가능 시 후속.
