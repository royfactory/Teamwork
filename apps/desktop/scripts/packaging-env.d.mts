export declare const LOCAL_FEED_PLACEHOLDER: string;
export declare function packagingPlan(
  env: Record<string, string | undefined>,
  args: readonly string[],
  assets?: { brandSvgs: readonly string[] },
): { errors: string[]; warnings: string[]; builderEnv: Record<string, string | undefined> };
