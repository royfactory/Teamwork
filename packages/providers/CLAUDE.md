# packages/providers — 외부 의존성 어댑터

실제 외부 서비스 연결은 나중에 한다. 지금은 **연결되어 있다고 가정하고** 로컬 대체재로 개발한다 (02 §5, 04 §9).

| 인터페이스 | 개발 중 구현 | 운영 (추후 연결) | 선택 환경변수 |
|---|---|---|---|
| `StorageProvider` | S3 호환 → SeaweedFS | S3 / 사내 스토리지 | `WEAVE_STORAGE_DRIVER` |
| `MailProvider` | SMTP → Mailpit | SMTP / SES | `WEAVE_MAIL_DRIVER` |
| `AuthProvider` | OIDC → mock-oauth2-server | Microsoft Entra ID | `WEAVE_AUTH_OIDC_ISSUER` |
| `SearchProvider` | PostgreSQL + pg_bigm | 같음 → Meilisearch(규모 확대 시) | `WEAVE_SEARCH_DRIVER` |
| `PushProvider` | Web Push (로컬 VAPID 키) | 운영 VAPID | `WEAVE_PUSH_VAPID_*` |

## 규칙
- `src/<종류>/index.ts`에서 인터페이스와 팩토리(`createStorageProvider(env)`)를 export한다. 구현체 파일은 `src/<종류>/<driver>.ts`
- 인터페이스에 특정 벤더의 타입(AWS SDK 타입 등)이 드러나지 않게 한다
- 구현체마다 같은 계약 테스트(`contract.test.ts`)를 돌린다. 새 구현체를 추가하면 계약 테스트를 통과해야 한다
- 비밀값은 환경변수로만 받는다. 코드나 테스트 픽스처에 넣지 않는다
