// Pump.fun Paper Sprint entrypoint (bounty
// u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c).
// The grader runs `node /bot/main.ts` under agent-fun/replay/v2:
// vendor/makefun-bot.ts owns the wire protocol, strategy.ts owns
// the trading decisions. Keeping the two apart means the strategy
// can be graded, swept and reasoned about without ever touching
// framing, and the shim can be checked against the protocol
// schema without reading a line of trading logic.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
