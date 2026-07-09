-- ============================================================================
-- kith-kin — DB/role provisioning (run ONCE)
-- ----------------------------------------------------------------------------
-- 실행자: kanban_user (그 PostgreSQL 컨테이너의 슈퍼유저, POSTGRES_USER)
-- 실행 위치: OCI Cloud Shell (Chuncheon) — 로컬 WSL은 Zscaler로 55951 직접접속 차단.
-- 자세한 런북: docs/DB-PROVISION.md
--
-- CREATE DATABASE 는 트랜잭션/다른 DB 안에서 실행 불가하므로 아래 블록을
-- 각각 별도 psql 연결로 실행한다 (DB-PROVISION.md 참고). 하나의 파일로
-- 한 번에 실행하지 말 것.
-- ============================================================================

-- [블록 1]  maintenance DB(kanban)에 접속해서 실행 --------------------------
--   psql "postgresql://kanban_user:<DB_PW>@168.107.16.250:55951/kanban"
CREATE DATABASE kithkin;

CREATE ROLE kithkin_app LOGIN PASSWORD '<APP_PW>';   -- <APP_PW> 를 실제 값으로 교체
GRANT ALL PRIVILEGES ON DATABASE kithkin TO kithkin_app;
ALTER DATABASE kithkin OWNER TO kithkin_app;

-- [블록 2]  새로 만든 kithkin DB에 접속해서 실행 ----------------------------
--   psql "postgresql://kanban_user:<DB_PW>@168.107.16.250:55951/kithkin"
-- ensureSchema() 가 public 스키마에 테이블을 CREATE 하려면 아래 권한이 필수
-- (PostgreSQL 15+ 는 public 스키마의 CREATE 기본권한이 없음).
GRANT ALL ON SCHEMA public TO kithkin_app;
ALTER SCHEMA public OWNER TO kithkin_app;

-- 확인:
--   psql "postgresql://kithkin_app:<APP_PW>@168.107.16.250:55951/kithkin" -c "\conninfo"
