# DB 프로비저닝 런북 — kith-kin 전용 postgres 컨테이너 (Path A · 격리 수준4)

> **실 배포 DB = 전용 VM `kithkin-db`(168.107.55.149:55952), cloud-init 자동 셋업.**
> 현재 운영은 kanban VM 공유가 아니라 **kithkin 전용 VM `kithkin-db`**
> (`VM.Standard.E2.1.Micro`, Always-Free, Chuncheon)를 별도 launch 하고,
> 인스턴스 `user_data`(cloud-init)가 부팅 시 Docker 설치 + `kithkin-pg`(postgres:16,
> db·role env 자동 생성) 기동 + iptables 55952 개방을 **SSH-free** 로 수행한다.
> 전용 NSG `kithkin-nsg`(55952 ingress)를 VNIC 에 attach 하고 공유 Security List 는
> 무수정. 아래 (a)~(f) 절차는 **kanban VM 위 컨테이너 방식(대안)** 서술이며,
> cloud-init 은 (c) 스크립트 본문을 `user_data` 로 넣어 자동화한 형태다.

kith-kin은 **전용 PostgreSQL 16 컨테이너 `kithkin-pg`** 를 전용 VM `kithkin-db`
(`168.107.55.149`) 위에 띄우고, 앱은 그 컨테이너
(`:55952`)로 접속한다. kanban의 `kanban-pg`(:55951)와는 **물리적으로 분리된
컨테이너**라 격리 수준4다.

> **컨테이너 env가 db·role을 자동 생성한다.** `POSTGRES_USER=kithkin_app` /
> `POSTGRES_PASSWORD` / `POSTGRES_DB=kithkin` 를 주면 컨테이너 첫 부팅에
> database `kithkin` 과 role `kithkin_app` 이 만들어진다. 따라서 예전 수준3
> 방식의 **Cloud Shell `CREATE DATABASE`/`CREATE ROLE`/`GRANT` 는 더 이상
> 필요 없다.** (수준3 방식은 문서 하단 "대안" 절에 축약 보관.)

이 절차는 **최초 1회만** 수행한다. 이후 테이블 생성은 앱의 `ensureSchema()`가
배포 시 멱등 처리한다.

## 왜 VM에서 실행하나 (로컬 아님)
- 회사 PC/WSL은 **Zscaler(TLS MITM)** 때문에 VM(ssh 22)·DB(55952) 직접 접속이
  차단된다. 따라서 아래 컨테이너 기동은 **OCI Cloud Shell → ssh 로 VM 위에서**
  실행한다(또는 인스턴스 cloud-init user_data 에 넣는다).
- OCI Cloud Shell 은 OCI 망에서 나가므로 차단되지 않는다.

## 값
- `<APP_PW>` = kith-kin 전용으로 새로 정하는 강한 비밀번호
  (컨테이너 `POSTGRES_PASSWORD` = role `kithkin_app` 비밀번호). Git 커밋 금지.

---

## 주(Primary) 절차 — 전용 컨테이너 생성

### (a) OCI Cloud Shell 열기
OCI 콘솔(브라우저) → 우상단 **Cloud Shell** 열기 (리전: Chuncheon).

### (b) VM 으로 ssh
```bash
ssh -i ~/.ssh/oracle_kanban ubuntu@168.107.16.250
```

### (c) 컨테이너 기동 — `scripts/kithkin-container.sh`
repo 의 `scripts/kithkin-container.sh` 내용을 VM 에서 실행한다(멱등, `if !
docker ps -a | grep kithkin-pg` 가드). `APP_PW` 는 실행 시 주입한다.
```bash
# scripts/kithkin-container.sh 를 VM 으로 복사했거나 붙여넣은 뒤:
sudo APP_PW='<APP_PW>' bash scripts/kithkin-container.sh
```
스크립트가 하는 일(요약):
```bash
docker run -d --name kithkin-pg --restart unless-stopped \
  -e POSTGRES_USER=kithkin_app \
  -e POSTGRES_PASSWORD='<APP_PW>' \
  -e POSTGRES_DB=kithkin \
  -p 55952:5432 \
  -v kithkin-pgdata:/var/lib/postgresql/data \
  postgres:16
```
> cloud-init 를 쓴다면 위 스크립트 본문을 인스턴스 `user_data` 의 `runcmd:` 로
> 넣어도 된다(부팅 시 1회 실행).

### (d) VM 방화벽(iptables) 55952 개방
Ubuntu 기본 iptables 가 55952 를 막으므로 열어준다(스크립트에 포함됨).
```bash
sudo iptables -I INPUT 6 -p tcp --dport 55952 -j ACCEPT
sudo netfilter-persistent save
```

### (e) OCI 네트워킹 — **전용 NSG `kithkin-nsg` 로 55952 개방**
> ⚠ **공유 Default Security List(22·55951 규칙 포함)는 절대 건드리지 말 것.**
> Security List 의 `update` 는 규칙 **전체 교체**라 오조작 시 kanban 의 22·55951
> ingress 가 날아가 kanban 이 깨진다. 대신 **가산적(additive)** 인 **NSG(Network
> Security Group)** 로 55952 만 독립 개방한다. NSG 규칙은 kanban 규칙과 완전히
> 독립적이라 서로 영향이 없다.

**OCI CLI (Cloud Shell 에서, 라이브 실행 — 아래는 런북 예시):**
```bash
# 0) 대상 VM 이 속한 VCN/Compartment OCID 확보
COMPARTMENT_OCID="<compartment-ocid>"
VCN_OCID="<vcn-ocid>"

# 1) 전용 NSG 생성
NSG_OCID=$(oci network nsg create \
  --compartment-id "$COMPARTMENT_OCID" \
  --vcn-id "$VCN_OCID" \
  --display-name kithkin-nsg \
  --query 'data.id' --raw-output)

# 2) ingress 규칙 1개 추가 — TCP dest 55952, source 0.0.0.0/0
oci network nsg rules add --nsg-id "$NSG_OCID" --security-rules '[{
  "direction": "INGRESS",
  "protocol": "6",
  "source": "0.0.0.0/0",
  "sourceType": "CIDR_BLOCK",
  "tcpOptions": { "destinationPortRange": { "min": 55952, "max": 55952 } }
}]'
# (CLI 버전에 따라 서브커맨드가 `oci network nsg-security-rule add` 형태일 수 있음)

# 3) kithkin-pg VM 의 VNIC 에 NSG attach (기존 NSG 있으면 병합해서 함께 지정)
INSTANCE_OCID="<kithkin-pg-vm-instance-ocid>"
VNIC_OCID=$(oci compute instance list-vnics \
  --instance-id "$INSTANCE_OCID" \
  --query 'data[0]."id"' --raw-output)
oci network vnic update --vnic-id "$VNIC_OCID" --nsg-ids "[\"$NSG_OCID\"]"
#   ⚠ VNIC 에 이미 다른 NSG 가 붙어 있으면 --nsg-ids 는 **전체 교체**다.
#      기존 목록을 조회해 새 NSG_OCID 를 append 한 배열로 지정할 것:
#      oci network vnic get --vnic-id "$VNIC_OCID" --query 'data."nsg-ids"'
```

**콘솔 대안:** Networking → Network Security Groups → **Create NSG**(`kithkin-nsg`,
같은 VCN) → ingress rule 추가(Source `0.0.0.0/0`, IP Protocol TCP, Dest port
`55952`) → 대상 Instance → Attached VNIC → **Edit NSGs** 에서 `kithkin-nsg` 추가.

> **차선책(NSG 를 못 쓸 때):** Default Security List 를 수정하지 말고, **새
> Security List 를 별도 생성**해 55952 ingress 만 담아 서브넷에 추가로 붙인다.
> 어느 경우든 **공유 Default Security List 는 무수정** 원칙을 지킨다.

### (f) 검증
```bash
# VM 에서:
docker ps --format '{{.Names}} {{.Status}} {{.Ports}}'   # kithkin-pg :55952 확인
docker exec kithkin-pg pg_isready -U kithkin_app          # accepting connections
# Cloud Shell 에서 접속 검증(선택):
psql "postgresql://kithkin_app:<APP_PW>@168.107.16.250:55952/kithkin" -c "\conninfo"
```

## 완료 후: 앱 접속 문자열
kith-kin Vercel 프로젝트 env 에 등록:
```
DATABASE_URL=postgresql://kithkin_app:<APP_PW>@168.107.16.250:55952/kithkin
```
배포되면 앱의 `ensureSchema()`가 `family` / `family_member` 테이블을 멱등 생성한다.

## 롤백 (필요 시)
```bash
# VM: 컨테이너/볼륨 제거 (데이터 삭제 주의)
docker rm -f kithkin-pg && docker volume rm kithkin-pgdata
# OCI: VNIC 에서 kithkin-nsg detach 후 NSG 삭제
#   oci network vnic update --vnic-id "$VNIC_OCID" --nsg-ids '[]'
#   oci network nsg delete --nsg-id "$NSG_OCID"
```

---

## 대안: 수준3 (공유 kanban DB 재사용) — 축약 보관

전용 컨테이너 대신 **기존 kanban PostgreSQL(:55951) 안에 별도 database + role** 로
논리 격리하던 방식. Path A 채택으로 **현재는 사용하지 않는다.** 공유 인스턴스로
되돌릴 때만 참고. 상세 SQL 은 `sql/provision_kithkin.sql`.

```bash
# OCI Cloud Shell (Chuncheon). kanban_user = 슈퍼유저.
SU="postgresql://kanban_user:<DB_PW>@168.107.16.250:55951"
psql "$SU/kanban"  -c "CREATE DATABASE kithkin;"
psql "$SU/kanban"  -c "CREATE ROLE kithkin_app LOGIN PASSWORD '<APP_PW>';"
psql "$SU/kanban"  -c "GRANT ALL PRIVILEGES ON DATABASE kithkin TO kithkin_app;"
psql "$SU/kanban"  -c "ALTER DATABASE kithkin OWNER TO kithkin_app;"
psql "$SU/kithkin" -c "GRANT ALL ON SCHEMA public TO kithkin_app;"
psql "$SU/kithkin" -c "ALTER SCHEMA public OWNER TO kithkin_app;"
# 이 방식의 DATABASE_URL 은 :55951/kithkin. Path A 는 :55952/kithkin.
```
- `<DB_PW>` = `~/.claude/kanban-personal-secrets` 의 `DB_PASSWORD`(kanban_user).
- `CREATE DATABASE` 는 트랜잭션 밖 단독 실행이라 `-c` 로 나눠 실행.
