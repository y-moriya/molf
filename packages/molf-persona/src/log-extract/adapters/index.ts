import type { SiteLogAdapter } from "../types";
import { asbntbyJunalogAdapter } from "./asbntby-junalog";
import { asbntbySowAdapter } from "./asbntby-sow";
import { eurosGunjobiyoriAdapter } from "./euros-gunjobiyori";
import { gijiAssetsAdapter } from "./giji-assets";
import { marchociasSowAdapter } from "./marchocias-sow";
import { melonCirrusAdapter } from "./melon-cirrus";
import { ninjinixBbsAdapter } from "./ninjinix-bbs";
import { realSowAdapter } from "./real-sow";
import { sgnewGunjobiyoriAdapter } from "./sgnew-gunjobiyori";
import { starHunterSowAdapter } from "./star-hunter-sow";
import { wolftenGunjobiyoriAdapter } from "./wolften-gunjobiyori";

export const SITE_LOG_ADAPTERS: readonly SiteLogAdapter[] = [
  melonCirrusAdapter,
  asbntbyJunalogAdapter,
  ninjinixBbsAdapter,
  gijiAssetsAdapter,
  marchociasSowAdapter,
  starHunterSowAdapter,
  asbntbySowAdapter,
  realSowAdapter,
  wolftenGunjobiyoriAdapter,
  eurosGunjobiyoriAdapter,
  sgnewGunjobiyoriAdapter,
];

export function findSiteLogAdapter(url: string): SiteLogAdapter | null {
  for (const adapter of SITE_LOG_ADAPTERS) {
    if (adapter.matchesUrl(url)) {
      return adapter;
    }
  }
  return null;
}

export { asbntbyJunalogAdapter } from "./asbntby-junalog";
export { asbntbySowAdapter } from "./asbntby-sow";
export { eurosGunjobiyoriAdapter } from "./euros-gunjobiyori";
export { gijiAssetsAdapter } from "./giji-assets";
export { marchociasSowAdapter } from "./marchocias-sow";
export { melonCirrusAdapter } from "./melon-cirrus";
export { ninjinixBbsAdapter } from "./ninjinix-bbs";
export { realSowAdapter } from "./real-sow";
export { sgnewGunjobiyoriAdapter } from "./sgnew-gunjobiyori";
export { starHunterSowAdapter } from "./star-hunter-sow";
export { wolftenGunjobiyoriAdapter } from "./wolften-gunjobiyori";
