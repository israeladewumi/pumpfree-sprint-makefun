# Pump.fun Paper Sprint — Trading Bot

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/israeladewumi/pumpfree-sprint-makefun/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/israeladewumi/pumpfree-sprint-makefun/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Bounty: https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c

## What this is

A deterministic paper-trading bot for make.fun's pumpfun-replay
template. The competition replays six hours of Pump.fun launches
recorded after entries close and ranks entries by net PnL, so the
bot's job is simple to state and hard to do well: finish the
replay with more SOL than it started with, after every fee.

The rules the bot plays under:

- Paper capital of 10 SOL. No real funds ever move.
- At most five open positions at any moment.
- Orders are decided once per slot batch, never mid-batch.
- Communication follows the replay protocol agent-fun/replay/v2:
  the harness sends hello, then a stream of batch messages
  carrying new launches and trades, then done. The bot answers
  each batch with the orders it wants filled at that point.

The code is split by responsibility:

- `main.ts` is the entry point. It wires the protocol shim to
  the strategy and owns the run loop.
- `strategy.ts` holds the trading logic: which launches to
  touch, how much to put on, and when to get out.
- `vendor/makefun-bot.ts` is the kit's protocol shim. It speaks
  agent-fun/replay/v2 so the strategy never parses raw harness
  messages itself.

Everything is deterministic: same replay in, same decisions out,
every run. The harness executes each entry twice and requires
byte-identical action logs, so the strategy reads nothing but
the batch stream — no clock, no randomness, no environment.

## Strategy

This bot does not try to predict which launch will run. Nobody
can, reliably, in the first minutes of a coin's life. Instead
it bets on the shape of the distribution: most launches die
quickly, a small number run several fold, and the winners pay
far more than the losers cost if the sizing is right. Convexity
over prediction.

In practice that means three things. First, screen cheaply and
widely: the bot looks for young launches with broad, continuing
demand — several distinct buyers, real inflow, a creator who
bought a sane amount, no bundled launch pattern — rather than
trying to anoint a single winner. Second, size so a runner
matters: the first tranche is small, and real size arrives only
after the position's liquidation gain (what the curve would
actually pay, net of fees) confirms, accumulating toward a
stake goal that rises once the trade is well ahead. Third,
bleed slowly on the rest: unconfirmed trades are cut by a hard
stop, a trailing stop, and fade or creator-dump exits; at +50%
the whole position is banked and the slot recycles into a fresh
launch, because holding a tail past that point round-trips to
breakeven more often than it extends.

Two guards protect the shape. An end-of-window rule stops new
entries in the last stretch of the six hours and closes flat
trades near the end — a launch bought with twenty minutes left
cannot mature, it can only bleed fees into the flatten. And the
20-coin round-trip guardrail is paced with tiny probes on deep
curves, aimed just above the bar, because every unnecessary
probe pays two transaction fees for nothing.

This revision's one change over its predecessor shape is fill
discipline: buys are refused if they would fill more than 3.5%
through the decision price (top-ups 2.5%), and the trailing
stop sits at 7.5% instead of 9%. Orders fill two slots after
they are decided, so a loose slippage limit means chasing a
price that no longer exists. Roughly 110 more aggressive
variants — larger stake goals, wider stops, broader screens,
scalp and momentum-continuation lanes — were tested on the
same multi-window protocol and rejected on evidence; the
numbers are in the validation section.

## Validation

Every change was judged on multi-window walk-forward evidence,
never on a single window: four consecutive 6h windows matching
the final's shape, eight held-out 3h slices, ten fresh 6h
windows at 2h offsets whose boundaries were never used in
tuning, and alternate failed-transaction keys. All figures are
SOL per 6h window unless stated.

- Walk-forward: **+0.603** mean (4/4 windows positive:
  +0.062, +0.288, +0.220, +1.844) against +0.587 for the
  predecessor shape and 0.000 for hold-cash.
- Held-out pooled: **+2.368** against +2.307.
- Fresh held-out: **+0.282** mean (8/10 positive, worst
  −0.087) against +0.268 (worst −0.126).
- Alternate fail keys: **+0.594** against +0.580.
- Guardrails: 22–24 round-trip coins per window against the
  20-coin bar; max drawdown at most 2.3% against the 50% cap.

The honest caveat: profit is runner-concentrated. In a six-hour
window with no qualifying runner the bot scores near zero
(guardrails and drawdown stay safe), and placement still needs
a runner to land in-window. The bot raises the capture and cuts
the bleed; it does not remove the variance.

## Running it locally

You need Node.js 22 or newer, which runs the TypeScript entry
point directly. From this directory:

```bash
node main.ts
```

On its own the bot waits for the replay harness — it is a
protocol participant, not a standalone script. Feed it a replay
over agent-fun/replay/v2: hello first, then batch messages with
launches and trades slot by slot, then done. The bot answers
each batch with its orders; the harness applies fills and tracks
the paper balance. The kit's `grade-local` command is the
quickest check that it starts, trades, and shuts down cleanly.

## Licence

MIT — see LICENSE.
