// 설치 파일을 만들기 전에 박을 환경변수를 검사한다 (DESK-01, DESK-04). scripts/package.mjs가 쓰고 단위 테스트가 확인한다.
// - WEAVE_WEB_ORIGIN: 항상 필요, https만 (설치된 앱은 http 루프백도 받지 않는다)
// - WEAVE_DESKTOP_UPDATE_FEED: 배포 빌드는 필요, https만. `--dir`(로컬 확인용)은 없어도 되고,
//   그때 electron-builder의 app-update.yml에만 로컬 주소를 넣는다(앱 설정에는 박지 않으므로 업데이트 확인은 꺼진다)
// - 그 밖의 origin 목록도 https만
// - 아이콘: 회사 심볼 원본 SVG(packages/ui/assets/brand/*.svg)가 없으면 배포 빌드는 실패한다(06 §6, D7).
//   임시 아이콘(흰 고리)으로 꼭 만들어야 하면 WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1 (경고를 남긴다). --dir는 검사하지 않는다

export const LOCAL_FEED_PLACEHOLDER = 'http://localhost:8090/';

const httpsOnly = (name, raw, errors) => {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password)
      errors.push(`${name}은(는) https 주소여야 합니다: ${raw}`);
  } catch {
    errors.push(`${name}이(가) URL이 아닙니다: ${raw}`);
  }
};

/**
 * @param {Record<string, string | undefined>} env
 * @param {readonly string[]} args electron-builder에 넘길 인자
 * @param {{ brandSvgs: readonly string[] }} assets packages/ui/assets/brand/ 안의 SVG 파일 이름
 * @returns {{ errors: string[], warnings: string[], builderEnv: Record<string, string | undefined> }}
 */
export function packagingPlan(env, args, assets = { brandSvgs: [] }) {
  const errors = [];
  const warnings = [];
  const local = args.includes('--dir');
  const val = (k) => (env[k] && env[k].trim() !== '' ? env[k].trim() : undefined);

  const origin = val('WEAVE_WEB_ORIGIN');
  if (!origin)
    errors.push('WEAVE_WEB_ORIGIN이 없습니다. 설치 파일이 로드할 웹 앱 주소(https)를 넣어 주세요');
  else httpsOnly('WEAVE_WEB_ORIGIN', origin, errors);

  const feed = val('WEAVE_DESKTOP_UPDATE_FEED');
  if (feed) httpsOnly('WEAVE_DESKTOP_UPDATE_FEED', feed, errors);
  else if (!local)
    errors.push(
      'WEAVE_DESKTOP_UPDATE_FEED가 없습니다. 배포 빌드는 업데이트 피드(https)가 필요합니다 (로컬 확인은 --dir)',
    );

  for (const k of ['WEAVE_DESKTOP_AUTH_ORIGINS', 'WEAVE_DESKTOP_STORAGE_ORIGINS'])
    for (const o of (val(k) ?? '').split(',').filter((s) => s.trim() !== ''))
      httpsOnly(k, o.trim(), errors);

  if (args.includes('--linux') && !local)
    errors.push(
      'Linux 설치 파일은 배포하지 않습니다 (AppImage 자동 업데이트는 서명을 확인하지 않는다, DESK-04)',
    );

  if (!local && assets.brandSvgs.length === 0) {
    if (env.WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON === '1')
      warnings.push(
        '임시 아이콘(흰 고리)으로 설치 파일을 만듭니다. 회사 심볼 원본을 받으면 교체해야 합니다 (06 §6, D7)',
      );
    else
      errors.push(
        '회사 심볼 원본 SVG가 없습니다(packages/ui/assets/brand/). 임시 아이콘으로 배포할 수 없습니다. 꼭 필요하면 WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1',
      );
  }

  return {
    errors,
    warnings,
    // 앱에 박는 값(build.mjs)은 env 그대로, electron-builder publish.url에만 로컬 자리표시 주소를 쓴다
    builderEnv: { ...env, WEAVE_DESKTOP_UPDATE_FEED: feed ?? LOCAL_FEED_PLACEHOLDER },
  };
}
