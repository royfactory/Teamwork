# infra — 개발용 로컬 인프라

`docker-compose.yml`은 실제 외부 서비스를 대신하는 로컬 대체재를 띄운다 (04 §11.1). 운영 인프라는 아직 정하지 않았다(04 §15 R1).

| 서비스 | 이미지 | 포트 | 대체하는 것 |
|---|---|---|---|
| postgres | `infra/postgres/Dockerfile` (`postgres:17.12-bookworm` + pg_bigm `v1.2-20261118`) | 5432 | 운영 DB |
| redis | `redis:7.4.7-alpine` (AOF 켬) | 6379 | Pub/Sub, 큐, 프레즌스 |
| storage | `chrislusf/seaweedfs:4.57` + `storage-init`(버킷 `weave-dev` 생성) | 8333(S3) / 8888(Filer UI) | S3 |
| mailpit | `axllent/mailpit:v1.34.1` | 1025 / 8025(웹 UI) | SMTP |
| mock-oauth | `ghcr.io/navikt/mock-oauth2-server:8.0.0` | 9080 (issuer `/default`) | Google Workspace / 사내 IdP |

- 호스트 포트는 모두 루트 `.env`의 `WEAVE_*_PORT`로 바꿀 수 있다(포트 충돌 시).
- MinIO는 공식 커뮤니티 이미지 배포가 중단되어 SeaweedFS를 쓴다.
- 실행: 루트에서 `pnpm infra:up` (healthy가 될 때까지 기다린다)

## 규칙
- 개발용 비밀값은 `.env.example`에 더미 값으로만 둔다. 실제 `.env`는 커밋하지 않는다
- 이미지 태그는 고정한다(`latest` 금지)
- 포트나 서비스를 바꾸면 `packages/providers/CLAUDE.md`의 표와 `dev-env` 스킬도 고친다
