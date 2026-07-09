# DB 프로비저닝 런북 — `kithkin` database + `kithkin_app` role

kith-kin은 기존 kanban의 self-hosted **PostgreSQL 16**(Oracle Cloud VM `168.107.16.250:55951`)을
재사용하되, **별도 database `kithkin` + 전용 role `kithkin_app`** 로 논리 격리한다.

이 절차는 **최초 1회만** 수행한다. 이후 테이블 생성은 앱의 `ensureSchema()`가 자동 처리한다.

## 왜 OCI Cloud Shell인가
- 회사 PC/WSL은 **Zscaler(TLS MITM)** 때문에 `168.107.16.250:55951` 직접 접속이 차단된다.
- OCI Cloud Shell은 OCI 망에서 나가므로 차단되지 않고, VM의 Security List가 55951 ingress를 허용한다.
- `kanban_user`는 컨테이너 생성 시 `POSTGRES_USER`로 지정되어 **슈퍼유저**(CREATEDB·CREATEROLE 보유)라
  별도 슈퍼유저 프로비저닝이 필요 없다.

## 값
- `<DB_PW>` = `~/.claude/kanban-personal-secrets` 의 `DB_PASSWORD` (kanban_user 비밀번호)
- `<APP_PW>` = kith-kin 전용으로 새로 정하는 비밀번호 (아래에서 role 생성 시 사용)

## 절차

```bash
# OCI 콘솔(브라우저) → 우상단 Cloud Shell 열기 (리전: Chuncheon)
SU="postgresql://kanban_user:<DB_PW>@168.107.16.250:55951"

# 1) database + role + DB 권한  (maintenance DB=kanban 에 접속)
psql "$SU/kanban" -c "CREATE DATABASE kithkin;"
psql "$SU/kanban" -c "CREATE ROLE kithkin_app LOGIN PASSWORD '<APP_PW>';"
psql "$SU/kanban" -c "GRANT ALL PRIVILEGES ON DATABASE kithkin TO kithkin_app;"
psql "$SU/kanban" -c "ALTER DATABASE kithkin OWNER TO kithkin_app;"

# 2) public 스키마 권한  (새 kithkin DB 에 접속) — ensureSchema의 CREATE에 필수
psql "$SU/kithkin" -c "GRANT ALL ON SCHEMA public TO kithkin_app;"
psql "$SU/kithkin" -c "ALTER SCHEMA public OWNER TO kithkin_app;"

# 3) 확인
psql "postgresql://kithkin_app:<APP_PW>@168.107.16.250:55951/kithkin" -c "\conninfo"
```

> 참고: `sql/provision_kithkin.sql` 에 동일 내용이 블록으로 정리되어 있다.
> `CREATE DATABASE`는 트랜잭션 밖 단독 실행이어야 하므로 위처럼 `-c` 로 나눠 실행한다.

## 완료 후: 앱 접속 문자열
kith-kin Vercel 프로젝트 env에 등록:
```
DATABASE_URL=postgresql://kithkin_app:<APP_PW>@168.107.16.250:55951/kithkin
```
배포되면 앱의 `ensureSchema()`가 `family` / `family_member` 테이블을 멱등 생성한다 (로컬 DB 접속 불필요).

## 롤백 (필요 시)
```bash
psql "$SU/kanban" -c "DROP DATABASE IF EXISTS kithkin;"
psql "$SU/kanban" -c "DROP ROLE IF EXISTS kithkin_app;"
```
