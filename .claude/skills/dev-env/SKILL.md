---
name: dev-env
description: 세아위브 로컬 개발 환경(docker 인프라, DB 마이그레이션·시드, web/server 개발 서버)을 띄우고 동작을 확인할 때 사용한다. "로컬에서 띄워줘", "개발 서버 실행", "화면 확인해줘" 같은 요청에 쓴다.
---

# 로컬 개발 환경

> `pnpm`이 없으면 `corepack enable` (권한 문제가 있으면 `corepack enable --install-directory ~/.local/bin pnpm` 후 `PATH`에 추가). 버전은 `package.json`의 `packageManager`(pnpm 12.26.0)를 따른다.

## 1. 사전 확인
```bash
node -v          # .nvmrc 버전과 같아야 한다
pnpm -v
docker info >/dev/null && echo docker-ok
test -f .env || cp .env.example .env   # 실제 비밀값은 넣지 않는다
```

## 2. 인프라
```bash
pnpm infra:up      # healthy가 될 때까지 기다린다. 포트 충돌이면 .env의 WEAVE_*_PORT를 바꾼다
pnpm infra:ps
```
| 확인 | 주소 |
|---|---|
| SeaweedFS Filer (업로드 파일) | http://localhost:8888/buckets/weave-dev/ |
| Mailpit (보낸 메일 확인) | http://localhost:8025 |
| Mock OAuth | http://localhost:9080/default/.well-known/openid-configuration |

## 3. DB
```bash
pnpm db:migrate
pnpm db:seed          # 사용자 30명, 워크스페이스 2개, 메시지 1만 건
# 부하 테스트용: pnpm db:seed:load  (메시지 100만 건, 약 5분, 기존 데이터 삭제)
```
시드 계정: `alice@sae-a.test` ~ `dan@sae-a.test` 30명, 비밀번호 `weave-dev-1234` (`packages/db/src/seed/data.ts`). 이미 데이터가 있으면 시드는 건너뛴다 → `pnpm db:seed --reset`

## 4. 개발 서버
```bash
pnpm dev    # web(Vite) + server(api, gateway, worker)
```
- 백그라운드로 실행하고, 로그에서 `api listening`, `gateway listening`, `worker ready`를 확인한다
- 웹: http://localhost:5173 (`/api`는 4000으로 프록시)
- 헬스체크: `curl localhost:4000/api/v1/health`, `curl localhost:4001/health` → `{"status":"ok",…}`

## 5. 동작 확인 (변경을 확인할 때)
- 실시간 기능은 **사용자 두 명**으로 확인한다(브라우저 컨텍스트 2개, 또는 일반 창 + 시크릿 창)
- 이메일은 Mailpit, 파일은 SeaweedFS Filer, 이벤트는 `events` 테이블을 본다
- 확인한 것과 확인하지 못한 것을 구분해서 보고한다

## 6. 정리
```bash
pnpm infra:down               # 컨테이너 중지 (데이터 유지)
pnpm infra:reset              # 볼륨까지 삭제 → 다시 하려면 migrate와 seed부터
```
`infra:reset`은 로컬 데이터를 모두 지우므로 사용자에게 먼저 확인한다.
