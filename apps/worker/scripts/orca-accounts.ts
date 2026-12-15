/**
 * Prints Orca's devnet Whirlpool program, config, config extension and splash-pool fee
 * tier: the accounts to clone onto a local validator for scripts/guard-proof.ts.
 */
import { SPLASH_POOL_TICK_SPACING } from "@orca-so/whirlpools";
import {
  getFeeTierAddress,
  getWhirlpoolsConfigExtensionAddress,
  WhirlpoolDeployment,
} from "@orca-so/whirlpools-client";

const d = WhirlpoolDeployment.devnet;
console.log(
  JSON.stringify({
    program: d.programId,
    config: d.configAddress,
    configExtension: (await getWhirlpoolsConfigExtensionAddress(d))[0],
    splashFeeTier: (await getFeeTierAddress(SPLASH_POOL_TICK_SPACING, d))[0],
  }),
);
