import type { D1Migration } from "cloudflare:test";

import type { Env as AppEnv } from "../src/env";

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[];
      COLLECTOR_FIELD_CODES: string[];
      COLLECTOR_LEVEL_CODES: string[];
      MINI_APP_FLAGS: string[];
    }
  }
}
