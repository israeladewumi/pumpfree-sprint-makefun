// Pump.fun Paper Sprint strategy (free-entry six-hour sprint,
// bounty u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c).
//
// The bet this bot makes is about the shape of pump.fun returns,
// not about picking winners in advance. In any six-hour window
// most launches die within minutes and a small number run several
// fold. A bot that risks a little on many plausible launches,
// commits real size only once the market itself confirms, and
// banks profit mechanically will lose small and often, and win
// large and rarely. That asymmetry is the whole edge; everything
// below exists to protect it from fees, from late-window bleed,
// and from the bot's own enthusiasm.
//
// Three structural choices carry the design:
//
// 1. Confirmation scaling. The first tranche is deliberately
//    small. Size arrives in steps, each gated on the position's
//    liquidation gain (what the curve would actually pay us,
//    net of fees, not a mid-price fantasy) plus continuing
//    inflow. An unconfirmed trade can only lose its first
//    tranche; a confirmed one grows toward a stake goal that
//    itself rises once the trade is well ahead. The harness
//    caps each batch's buys on one mint at 1% of its real
//    reserve, so accumulation is necessarily gradual — the bot
//    asks for the full remaining goal every batch and lets the
//    cap pace it.
//
// 2. A mechanical profit ladder. At the first rung the position
//    is banked in full and the slot recycles into a fresh
//    launch; holding a tail past that point round-trips to
//    breakeven more often than it extends, on the evidence of
//    the walk-forward sweeps behind this design. A trailing
//    stop armed early protects gains below the rung, and a
//    hard stop plus fade/creator-dump cuts keep losers small.
//
// 3. Guardrail pacing without waste. The competition requires
//    round trips on at least 20 distinct coins. Real trades
//    bank most of those; tiny probes on deep curves top the
//    count up on a schedule, and the goal sits just above the
//    bar (22) because every unnecessary probe pays two
//    transaction fees and curve spread for nothing.
//
// Two further guards matter. An end-of-window rule stops new
// entries in the last stretch of the six hours and closes flat
// trades near the end: a launch bought with twenty minutes left
// cannot mature, it can only bleed fees into the flatten. And
// an equity/heat governor halves or halts sizing when equity
// sags or when recent launches almost never run — the same
// screen in a dead tape is a different, worse bet.
//
// Determinism is a hard requirement (the harness runs every
// entry twice and compares action logs byte for byte), so this
// file reads nothing but the batch stream: flow sums accumulate
// newest print first, candidates sort by score then mint, and
// every map iterates in insertion order.
//
// What this revision changed, and what it refused to change
// (gate record: pumpfree-gate-0505-dec11.md, 11 Dec 2026). The
// brief was aggression: the previous sprint's leaders ran far
// higher turnover and sizing than this shape. Roughly 110
// challenger variants were swept on the multi-window protocol
// (4x6h walk-forward, 8x3h held-out slices, fresh 2h-offset
// windows, alternate failed-transaction keys). Scaling stake
// goals to 3.5-7 SOL, wider stops, earlier or later profit
// rungs, broader entry screens, a marginal-coin tier, second
// legs, and two new turnover lanes (dip scalps on deep curves,
// momentum continuation on proven movers) all lost on dev or
// held-out windows — the momentum lane catastrophically
// (WF -1.148): buying proven movers at their peaks is exit
// liquidity, not edge. The 1%-of-reserve per-batch buy cap,
// not the tranche size, is what paces accumulation, so bigger
// tranches are inert. The one family that passed the swap
// gate on every leg was fill discipline: entry slippage
// 500 -> 350 bps, top-up slippage 300 -> 250 bps, trail
// 9% -> 7.5%. Refusing buys that would fill far through the
// decision price — the same logic that tightened sell
// slippage in an earlier revision — lifts WF +0.587 -> +0.603
// (4/4 windows), held-out pooled +2.307 -> +2.368, fresh
// held-out +0.268 -> +0.282, and improves the worst fresh
// window from -0.126 to -0.087. The margin is small and
// honest: this bot still wins by capturing the occasional
// runner cleanly, not by out-trading the field.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  // Launch screen: only young curves with real early demand.
  maxEntryAgeSlots: number;
  minRealQuoteSol: number;
  maxRealQuoteSol: number;
  minNetFlow10Sol: number;
  minBuyers30: number;
  minHolders: number;
  maxCreateSlotBuyers: number;
  maxSingleSellSol: number;
  minCreatorBuySol: number;
  maxCreatorBuySol: number;
  minFirstOutsideBuySol: number;
  minPrints: number;
  maxRunupFromLaunch: number;
  // Sizing: small first tranche, confirmation steps, stake goal.
  firstTrancheSol: number;
  strongFlow10Sol: number;
  strongTrancheSol: number;
  scoreSizing: number; // 0 = flat tranche; >0 scales tranche by flow score
  confirm1Gain: number;
  confirm1Sol: number;
  confirm2Gain: number;
  confirm2Sol: number;
  accumMinGain: number;
  accumMinFlow10Sol: number;
  stakeGoalSol: number;
  boostAtGain: number;
  boostMultiple: number;
  maxExposureSol: number;
  minBuySol: number;
  entrySlippageBps: number;
  topUpSlippageBps: number;
  // Exits: stop, trail, ladder, hold limits, fade cuts.
  stopLossFrac: number;
  trailArmGain: number;
  trailFrac: number;
  velocityTrail: number; // 0 = off; trail tightens on parabolic moves
  rung1Gain: number;
  rung1Share: number;
  rung2Gain: number;
  rung2Share: number;
  maxHoldSlots: number;
  maxHoldSlotsExtended: number;
  extendAtGain: number;
  flatHoldSlots: number; // 0 = off; close flat trades sooner
  flatGainCeil: number;
  fadeFlow10Sol: number;
  creatorDumpSol: number;
  reentryCooldownSlots: number;
  maxAttemptsPerCoin: number;
  secondLeg: number; // 0 = off; 1 = one re-entry after a banked runner
  secondLegSizeFrac: number;
  // Round-trip pacing and the equity governor.
  roundTripGoal: number;
  paceHorizonSecs: number;
  probeBuySol: number;
  equityHalveSol: number;
  equityHaltSol: number;
  coldHeatScale: number;
  warmHeatScale: number;
  // Marginal tier: near-miss launches at a tiny tranche (0 = off).
  tier2: number;
  tier2TrancheSol: number;
  tier2ConfirmGain: number;
  // End-of-window guard, seconds since first event (0 = off).
  endEntryHaltSecs: number;
  endFlatExitSecs: number;
  // Completion hold: pause trail/fade exits near graduation (0 = off).
  completionHoldRq: number;
  // Hot-tape stake-goal multiplier (1 = off).
  heatBoost: number;
  // Second-leg retrace requirement (price <= peak * this).
  secondLegRetrace: number;
  sellSlippageBps: number;
  fadeGainCeil: number; // fade/dump exits apply below this gain
  rung0Gain: number; // 0 = off; early partial bank
  rung0Share: number;
}

export const DEFAULT_PARAMS: Params = {
  maxEntryAgeSlots: 45,
  minRealQuoteSol: 0.8,
  maxRealQuoteSol: 9,
  minNetFlow10Sol: 0.3,
  minBuyers30: 3,
  minHolders: 5,
  maxCreateSlotBuyers: 3,
  maxSingleSellSol: 0.3,
  minCreatorBuySol: 0.2,
  maxCreatorBuySol: 3.5,
  minFirstOutsideBuySol: 0.3,
  minPrints: 5,
  maxRunupFromLaunch: 10,
  firstTrancheSol: 0.1,
  strongFlow10Sol: 1.0,
  strongTrancheSol: 0.2,
  scoreSizing: 0,
  confirm1Gain: 0.12,
  confirm1Sol: 0.12,
  confirm2Gain: 0.3,
  confirm2Sol: 0.24,
  accumMinGain: -0.12,
  accumMinFlow10Sol: -0.8,
  stakeGoalSol: 2.5,
  boostAtGain: 0.3,
  boostMultiple: 1.8,
  maxExposureSol: 8.5,
  minBuySol: 0.03,
  entrySlippageBps: 350,
  topUpSlippageBps: 250,
  stopLossFrac: 0.12,
  trailArmGain: 0.1,
  trailFrac: 0.075,
  velocityTrail: 0,
  rung1Gain: 0.5,
  rung1Share: 1.0,
  rung2Gain: 1.5,
  rung2Share: 0.3,
  maxHoldSlots: 400,
  maxHoldSlotsExtended: 900,
  extendAtGain: 0.2,
  flatHoldSlots: 0,
  flatGainCeil: 0.05,
  fadeFlow10Sol: 0.8,
  creatorDumpSol: 0.5,
  reentryCooldownSlots: 200,
  maxAttemptsPerCoin: 2,
  secondLeg: 0,
  secondLegSizeFrac: 0.5,
  roundTripGoal: 22,
  paceHorizonSecs: 18000,
  probeBuySol: 0.012,
  equityHalveSol: 8.2,
  equityHaltSol: 7.2,
  coldHeatScale: 0,
  warmHeatScale: 0.5,
  tier2: 0,
  tier2TrancheSol: 0.04,
  tier2ConfirmGain: 0.2,
  endEntryHaltSecs: 19800,
  endFlatExitSecs: 20700,
  completionHoldRq: 0,
  heatBoost: 1,
  secondLegRetrace: 0.85,
  sellSlippageBps: 500,
  fadeGainCeil: 0.05,
  rung0Gain: 0,
  rung0Share: 0.3,
};

const LAMPORTS_PER_SOL = 1e9;
const CURVE_FEE_RATE = 0.0125;
const PRINT_RETENTION_SLOTS = 340;

// Pacing constants. The guardrail bar is 20 distinct coins with a
// round trip of at least 0.01 SOL; probes run only on curves deep
// enough that a 0.012 SOL round trip costs little beyond its fees.
const PACING = {
  tripBankMinBuySol: 0.01,
  probeMinRealQuoteSol: 15,
  probeBuySlippageBps: 1000,
  probeSellSlippageBps: 10_000, // closing the trip matters, not the price
} as const;

// Reject parameter combinations that cannot describe a sane run
// rather than silently trading a broken configuration.
function assertParams(cfg: Params): void {
  if (!Number.isInteger(cfg.roundTripGoal) || cfg.roundTripGoal < 1) throw new Error('roundTripGoal must be a positive integer');
  if (!(cfg.paceHorizonSecs > 0)) throw new Error('paceHorizonSecs must be positive');
  if (!(cfg.probeBuySol > 0)) throw new Error('probeBuySol must be positive');
  if (!(cfg.maxExposureSol > 0)) throw new Error('maxExposureSol must be positive');
  if (!(cfg.stopLossFrac > 0)) throw new Error('stopLossFrac must be positive');
  if (!(cfg.rung1Gain < cfg.rung2Gain)) throw new Error('rung1Gain must sit below rung2Gain');
  if (!(cfg.equityHaltSol < cfg.equityHalveSol)) throw new Error('equityHaltSol must sit below equityHalveSol');
}

interface PrintRec { slot: number; buy: boolean; sol: number; wallet: string; px: number }

interface CoinRec {
  bornSlot: number | null;
  creator: string;
  launchPx: number;
  creatorBuySol: number;
  firstOutsideBuySol: number;
  biggestSellSol: number;
  createSlotBuyers: Set<string>;
  creatorDumped: boolean;
  peakPx: number;
  prints: PrintRec[];
  walletNetSol: Map<string, number>;
  attempts: number;
  lastExitSlot: number;
  bankedRunner: boolean; // a previous trade here banked the first rung
}

interface Trade {
  entrySlot: number;
  spentSol: number;
  addRung: number;
  peakValueSol: number;
  markValueSol: number;
  rung1Done: boolean;
  rung2Done: boolean;
  rung0Done: boolean;
  closing: boolean;
  confirmed: boolean;
  secondLeg: boolean;
  tier2: boolean;
}

// How much stake a trade may accumulate toward in total: the
// base goal, stepped up once the trade is well ahead, cut
// back for second legs, then scaled by the equity/heat
// governor and any hot-tape multiplier.
function stakeGoal(cfg: Params, gain: number, scale: number, secondLeg: boolean, heatMult = 1): number {
  const base = gain >= cfg.boostAtGain ? cfg.stakeGoalSol * cfg.boostMultiple : cfg.stakeGoalSol;
  const legAdjusted = secondLeg ? base * cfg.secondLegSizeFrac : base;
  return legAdjusted * scale * heatMult;
}

export function createStrategy(cfg: Params = DEFAULT_PARAMS): Bot {
  assertParams(cfg);
  const coins = new Map<Pubkey, CoinRec>();
  const trades = new Map<Pubkey, Trade>();
  const probes = new Set<Pubkey>();
  const bankedTrips = new Set<Pubkey>();
  const tripBuySol = new Map<Pubkey, number>();
  let firstEventTime: number | null = null;
  let lastEventTime: number | null = null;

  function coinFor(mint: Pubkey): CoinRec {
    const found = coins.get(mint);
    if (found !== undefined) return found;
    const fresh: CoinRec = {
      bornSlot: null, creator: '', launchPx: 0, creatorBuySol: 0,
      firstOutsideBuySol: -1, biggestSellSol: 0, createSlotBuyers: new Set<string>(),
      creatorDumped: false, peakPx: 0, prints: [], walletNetSol: new Map<string, number>(),
      attempts: 0, lastExitSlot: -1e12, bankedRunner: false,
    };
    coins.set(mint, fresh);
    return fresh;
  }

  // Net signed flow across the last `span` slots. The walk runs
  // from the newest print backwards and stops at the span edge,
  // which fixes the summation order so repeated runs agree to
  // the last bit.
  function netFlowOver(rec: CoinRec, nowSlot: number, span: number): number {
    const cutoff = nowSlot - span;
    let acc = 0;
    let idx = rec.prints.length - 1;
    while (idx >= 0) {
      const print = rec.prints[idx]!;
      if (print.slot <= cutoff) break;
      acc += print.buy ? print.sol : -print.sol;
      idx -= 1;
    }
    return acc;
  }

  // How many distinct wallets bought inside the span: breadth of
  // demand, not just its size.
  function buyerBreadth(rec: CoinRec, nowSlot: number, span: number): number {
    const cutoff = nowSlot - span;
    const seen = new Set<string>();
    for (let idx = rec.prints.length - 1; idx >= 0; idx--) {
      const print = rec.prints[idx]!;
      if (print.slot <= cutoff) break;
      if (print.buy) seen.add(print.wallet);
    }
    return seen.size;
  }

  // Return across the span: the latest in-span price against
  // the last price at or before the edge, or the first in-span
  // price when nothing older exists. Zero when there is no
  // usable anchor.
  function spanReturn(rec: CoinRec, nowSlot: number, span: number): number {
    const edge = nowSlot - span;
    let anchorPx = -1;
    let latestPx = 0;
    for (const print of rec.prints) {
      if (print.slot <= edge) {
        anchorPx = print.px;
      } else {
        if (anchorPx < 0) anchorPx = print.px;
        latestPx = print.px;
      }
    }
    if (anchorPx <= 0) return 0;
    return latestPx / anchorPx - 1;
  }

  // Wallets still net long more than dust.
  function liveHolders(rec: CoinRec): number {
    let count = 0;
    for (const net of rec.walletNetSol.values()) {
      if (net > 0.001) count += 1;
    }
    return count;
  }

  // Tape-heat sampler: of the launches now aged 200-2000
  // slots, how many ever printed at 1.5x their launch price.
  // Both heat consumers below read the same sample.
  function sampleTapeHeat(nowSlot: number): { sampled: number; hot: number } {
    let sampled = 0;
    let hot = 0;
    for (const rec of coins.values()) {
      if (rec.bornSlot === null || rec.launchPx <= 0) continue;
      const age = nowSlot - rec.bornSlot;
      if (age < 200 || age > 2000) continue;
      sampled += 1;
      if (rec.peakPx / rec.launchPx >= 1.5) hot += 1;
    }
    return { sampled, hot };
  }

  // A cold tape (under 5% of sampled launches ran) stands
  // entries down through coldHeatScale; a lukewarm one (under
  // 10%) scales them by warmHeatScale. Fewer than 20 samples
  // is no evidence either way, so the base scale stands.
  function heatScale(base: number, nowSlot: number): number {
    if (base <= 0) return base;
    const { sampled, hot } = sampleTapeHeat(nowSlot);
    if (sampled < 20) return base;
    const heat = hot / sampled;
    if (heat < 0.05) return base * cfg.coldHeatScale;
    if (heat < 0.1) return base * cfg.warmHeatScale;
    return base;
  }

  // Optional hot-tape stake-goal multiplier: only once at
  // least 10% of a properly sized sample has run.
  function heatGoalMult(nowSlot: number): number {
    if (cfg.heatBoost <= 1) return 1;
    const { sampled, hot } = sampleTapeHeat(nowSlot);
    if (sampled < 20) return 1;
    return hot / sampled >= 0.1 ? cfg.heatBoost : 1;
  }

  // Liquidation value of the full position against this
  // batch's marks: constant-product output on the virtual
  // reserves, never more than the real reserve actually
  // holds, less the curve fee and one transaction fee. Every
  // gain figure in this file keys off this number rather
  // than spot price, so a thin curve cannot flatter a
  // position it could not really pay out.
  function liquidationSol(state: BotState, mint: Pubkey, batch: Batch): number {
    const held = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (held === undefined || curve === undefined) return 0;
    const mark = batch.marks.find((m) => m.mint === mint);
    const vQuote = Number(mark ? mark.virtual_quote_reserves : curve.virtual_quote_reserves);
    const vToken = Number(mark ? mark.virtual_token_reserves : curve.virtual_token_reserves);
    const rQuote = Number(mark ? mark.real_quote_reserves : curve.real_quote_reserves);
    const tokens = Number(held.token_amount);
    let gross = (tokens * vQuote) / (vToken + tokens);
    if (gross > rQuote) gross = rQuote;
    const feeSol = Number(state.txFeeLamports()) / LAMPORTS_PER_SOL;
    return (gross * (1 - CURVE_FEE_RATE)) / LAMPORTS_PER_SOL - feeSol;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      const dumpedNow = new Set<Pubkey>();

      // Round-trip bookkeeping: a mint banks as a trip once a sell
      // fill leaves it flat after at least 0.01 SOL of buys.
      // Harness closes (client_id starting with '_') do not count.
      for (const fill of batch.fills) {
        if (fill.status !== 'filled' || fill.client_id.startsWith('_')) continue;
        if (fill.side === 'buy') {
          tripBuySol.set(fill.mint, (tripBuySol.get(fill.mint) ?? 0) + Number(fill.quote_lamports) / LAMPORTS_PER_SOL);
          continue;
        }
        const spent = tripBuySol.get(fill.mint) ?? 0;
        if (spent >= PACING.tripBankMinBuySol && !state.positions.has(fill.mint)) {
          bankedTrips.add(fill.mint);
          tripBuySol.delete(fill.mint);
        }
      }

      // Fold chain events into per-coin records.
      for (const event of batch.events) {
        if (event.block_time !== null) {
          if (firstEventTime === null) firstEventTime = event.block_time;
          if (lastEventTime === null || event.block_time > lastEventTime) lastEventTime = event.block_time;
        }
        if (event.event === 'CreateEvent') {
          const rec = coinFor(event.mint);
          rec.bornSlot = event.slot;
          rec.creator = event.creator;
          rec.launchPx = Number(event.virtual_quote_reserves) / Number(event.virtual_token_reserves);
        } else if (event.event === 'TradeEvent') {
          const rec = coinFor(event.mint);
          const sol = Number(event.sol_amount) / LAMPORTS_PER_SOL;
          const px = Number(event.virtual_quote_reserves) / Number(event.virtual_token_reserves);
          rec.prints.push({ slot: event.slot, buy: event.is_buy, sol, wallet: event.user, px });
          if (px > rec.peakPx) rec.peakPx = px;
          rec.walletNetSol.set(event.user, (rec.walletNetSol.get(event.user) ?? 0) + (event.is_buy ? sol : -sol));
          if (!event.is_buy && sol > rec.biggestSellSol) rec.biggestSellSol = sol;
          if (event.is_buy && event.user !== rec.creator && rec.firstOutsideBuySol < 0) rec.firstOutsideBuySol = sol;
          const atBirth = rec.bornSlot !== null && event.slot === rec.bornSlot;
          if (atBirth && event.is_buy && event.user === rec.creator) rec.creatorBuySol += sol;
          if (atBirth && event.is_buy && event.user !== rec.creator) rec.createSlotBuyers.add(event.user);
          if (!event.is_buy && event.user === rec.creator && sol >= cfg.creatorDumpSol) {
            rec.creatorDumped = true;
            dumpedNow.add(event.mint);
          }
          traded.add(event.mint);
        }
      }

      // Prints older than the retention window can no longer enter
      // any trailing computation; drop them to bound memory.
      for (const mint of traded) {
        const rec = coins.get(mint)!;
        let stale = 0;
        while (stale < rec.prints.length && rec.prints[stale]!.slot <= now - PRINT_RETENTION_SLOTS) stale += 1;
        if (stale > 0) rec.prints.splice(0, stale);
      }

      const pendingMints = new Set<Pubkey>();
      for (const p of state.pending.values()) pendingMints.add(p.order.mint);
      const orders: OrderInput[] = [];
      const orderCap = state.hello.caps.max_orders_per_batch;
      const txFeeSol = Number(state.txFeeLamports()) / LAMPORTS_PER_SOL;

      // Equity governor: halve size under the halve line, halt
      // under the halt line, then let tape heat scale further.
      let equity = Number(state.cash) / LAMPORTS_PER_SOL;
      for (const mint of state.positions.keys()) equity += Math.max(0, liquidationSol(state, mint, batch));
      let scale = equity < cfg.equityHaltSol ? 0 : equity < cfg.equityHalveSol ? 0.5 : 1;
      scale = heatScale(scale, now);
      const elapsedSecs = firstEventTime !== null && lastEventTime !== null ? lastEventTime - firstEventTime : 0;
      const entriesHalted = cfg.endEntryHaltSecs > 0 && elapsedSecs > cfg.endEntryHaltSecs;
      const endFlatExit = cfg.endFlatExitSecs > 0 && elapsedSecs > cfg.endFlatExitSecs;

      function sellShare(mint: Pubkey, share: number): boolean {
        const held = state.positions.get(mint);
        if (held === undefined || orders.length >= orderCap || pendingMints.has(mint)) return false;
        const part = (held.token_amount * BigInt(Math.round(share * 1000))) / 1000n;
        if (part <= 0n) return false;
        orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: cfg.sellSlippageBps });
        return true;
      }

      // ---- exits and the profit ladder ----
      // Every open trade is re-marked on liquidation value each
      // batch. Hard exits (stop, post-rung give-back, the
      // end-of-window flat close, the age cap) always apply;
      // the softer cuts (trail, flow fade, creator dump) pause
      // while a curve sits in the completion-hold zone near
      // graduation.
      for (const [mint, trade] of trades) {
        const held = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (held === undefined) {
          // No position left: either the exit filled (book the
          // exit slot so the re-entry cooldown runs from here)
          // or the entry never filled at all (hand the attempt
          // back; it was never really spent).
          if (!pendingMints.has(mint)) {
            trades.delete(mint);
            const rec = coinFor(mint);
            if (trade.confirmed) rec.lastExitSlot = now;
            else rec.attempts -= 1;
          }
          continue;
        }
        trade.confirmed = true;
        if (curve === undefined || curve.complete) continue;

        const value = liquidationSol(state, mint, batch);
        const cost = Number(held.cost_lamports) / LAMPORTS_PER_SOL;
        if (value > trade.peakValueSol) trade.peakValueSol = value;
        trade.markValueSol = value;
        const gain = cost > 0 ? value / cost - 1 : 0;
        const rec = coinFor(mint);

        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
        const nearGraduation = cfg.completionHoldRq > 0 && reserveSol >= cfg.completionHoldRq;

        // A parabolic last-10-slots burst optionally tightens
        // the trail, so a vertical spike gets banked instead
        // of ridden back down.
        const burst = spanReturn(rec, now, 10);
        const trailWidth = cfg.velocityTrail > 0 && burst > 0.25
          ? cfg.trailFrac * (1 - cfg.velocityTrail)
          : cfg.trailFrac;
        const trailLive = trade.peakValueSol >= cost * (1 + cfg.trailArmGain);
        const trailHit = trailLive && value < trade.peakValueSol * (1 - trailWidth);
        const flowFaded = netFlowOver(rec, now, 10) < -cfg.fadeFlow10Sol && gain < cfg.fadeGainCeil;
        const creatorExited = dumpedNow.has(mint) && gain < cfg.fadeGainCeil;
        const softCut = !nearGraduation && (trailHit || flowFaded || creatorExited);

        const stoppedOut = gain <= -cfg.stopLossFrac;
        const rungGivenBack = trade.rung1Done && gain < 0;
        const endWindowFlat = endFlatExit && gain < 0.1;

        // Trades in profit earn the long leash; flat ones are
        // cut on the short clock, or the tighter flat cap
        // when one is configured.
        let holdLimit = gain >= cfg.extendAtGain ? cfg.maxHoldSlotsExtended : cfg.maxHoldSlots;
        if (cfg.flatHoldSlots > 0 && gain < cfg.flatGainCeil) {
          holdLimit = Math.min(holdLimit, cfg.flatHoldSlots);
        }
        const agedOut = now - trade.entrySlot > holdLimit;

        const shouldClose = trade.closing || stoppedOut || rungGivenBack || softCut || endWindowFlat || agedOut;
        if (shouldClose) {
          trade.closing = true;
          sellShare(mint, 1);
          continue;
        }

        // Profit ladder, highest rung first; only one rung can
        // fire per batch. Banking rung 1 marks the coin as a
        // proven runner for any later second leg.
        if (trade.rung1Done && !trade.rung2Done && gain >= cfg.rung2Gain) {
          if (sellShare(mint, cfg.rung2Share)) trade.rung2Done = true;
        } else if (!trade.rung1Done && gain >= cfg.rung1Gain) {
          if (sellShare(mint, cfg.rung1Share)) {
            trade.rung1Done = true;
            rec.bankedRunner = true;
          }
        } else if (cfg.rung0Gain > 0 && !trade.rung0Done && !trade.rung1Done && gain >= cfg.rung0Gain) {
          if (sellShare(mint, cfg.rung0Share)) trade.rung0Done = true;
        }
      }

      // ---- probe sells: pacing trips close immediately ----
      for (const mint of probes) {
        const held = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (held === undefined) {
          if (!pendingMints.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingMints.has(mint)) continue;
        if (orders.length >= orderCap) break;
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: PACING.probeSellSlippageBps });
      }

      // ---- entry screens ----
      interface Candidate { mint: Pubkey; score: number; flow10: number; trancheSol: number; secondLeg: boolean; tier2: boolean }

      // The strict entry screen, in three passes. Availability
      // first: a live curve, nothing already working this mint,
      // a known birth slot, no creator dump. Then launch
      // quality: age inside the entry window, attempts and
      // cooldown respected, reserve in band, no ten-fold run-up
      // already gone, no bundled creation slot, no outsized
      // early sell, a creator buy that is neither dust nor a
      // whale, a first outside buy big enough to be real
      // demand, enough prints and holders. Then live demand:
      // the newest print is a buy, 10-slot net flow clears its
      // floor, price is rising across the span, and enough
      // distinct buyers showed up in 30 slots. Only a young
      // launch with broad, continuing demand survives all
      // three — the only kind this bot pays fees to touch.
      function screen(mint: Pubkey): Candidate | null {
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) return null;
        if (pendingMints.has(mint) || probes.has(mint) || trades.has(mint)) return null;
        const rec = coins.get(mint)!;
        if (rec.bornSlot === null || rec.creatorDumped) return null;

        const ageSlots = now - rec.bornSlot;
        // A coin that already banked a runner may be re-entered
        // once as a second leg: a wider age window and reserve
        // cap, reduced size, and only after a genuine retrace
        // from the peak (secondLeg stays off unless enabled).
        const secondLeg = cfg.secondLeg > 0 && rec.bankedRunner && rec.attempts >= 1;
        const ageCap = secondLeg ? cfg.maxEntryAgeSlots * 12 : cfg.maxEntryAgeSlots;
        if (ageSlots < 2 || ageSlots > ageCap) return null;
        if (rec.attempts >= cfg.maxAttemptsPerCoin + (secondLeg ? 1 : 0)) return null;
        if (now - rec.lastExitSlot < cfg.reentryCooldownSlots) return null;

        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
        const reserveCap = secondLeg ? cfg.maxRealQuoteSol * 4 : cfg.maxRealQuoteSol;
        if (reserveSol < cfg.minRealQuoteSol || reserveSol > reserveCap) return null;
        const spotPx = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        if (!secondLeg && rec.launchPx > 0 && spotPx / rec.launchPx - 1 > cfg.maxRunupFromLaunch) return null;
        if (secondLeg && rec.peakPx > 0 && spotPx > rec.peakPx * cfg.secondLegRetrace) return null;

        if (rec.createSlotBuyers.size > cfg.maxCreateSlotBuyers) return null;
        if (rec.biggestSellSol > cfg.maxSingleSellSol && !secondLeg) return null;
        if (rec.creatorBuySol < cfg.minCreatorBuySol || rec.creatorBuySol > cfg.maxCreatorBuySol) return null;
        if (rec.firstOutsideBuySol < cfg.minFirstOutsideBuySol) return null;
        if (rec.prints.length < cfg.minPrints) return null;
        if (liveHolders(rec) < cfg.minHolders) return null;

        const newest = rec.prints[rec.prints.length - 1];
        if (newest === undefined || !newest.buy) return null;
        const flow10 = netFlowOver(rec, now, 10);
        if (flow10 < cfg.minNetFlow10Sol) return null;
        if (spanReturn(rec, now, 10) <= 0) return null;
        if (buyerBreadth(rec, now, 30) < cfg.minBuyers30) return null;

        // First-tranche sizing: strong inflow earns the larger
        // tranche; optional score sizing scales it smoothly
        // with flow inside a fixed clamp; second legs shrink.
        let tranche = flow10 >= cfg.strongFlow10Sol ? cfg.strongTrancheSol : cfg.firstTrancheSol;
        if (cfg.scoreSizing > 0) {
          const k = Math.min(1.8, Math.max(0.6, 0.6 + cfg.scoreSizing * flow10));
          tranche = cfg.firstTrancheSol * k;
        }
        if (secondLeg) tranche *= cfg.secondLegSizeFrac;
        return { mint, score: flow10, flow10, trancheSol: tranche, secondLeg, tier2: false };
      }

      // Marginal tier (off by default): the hard live-demand
      // checks stay at full strength, but the soft launch
      // screens loosen — a slightly older window, a wider
      // reserve band, more creation-slot buyers tolerated, a
      // bigger early sell forgiven. The price of admission is
      // a tiny tranche, a score penalty that keeps these
      // behind every strict-screen candidate, and a harder
      // confirmation bar before any scaling.
      function screenTier2(mint: Pubkey): Candidate | null {
        if (cfg.tier2 <= 0) return null;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) return null;
        if (pendingMints.has(mint) || probes.has(mint) || trades.has(mint)) return null;
        const rec = coins.get(mint)!;
        if (rec.bornSlot === null || rec.creatorDumped) return null;

        const ageSlots = now - rec.bornSlot;
        if (ageSlots < 2 || ageSlots > cfg.maxEntryAgeSlots + 30) return null;
        if (rec.attempts >= cfg.maxAttemptsPerCoin) return null;
        if (now - rec.lastExitSlot < cfg.reentryCooldownSlots) return null;

        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
        if (reserveSol < cfg.minRealQuoteSol || reserveSol > cfg.maxRealQuoteSol + 6) return null;
        const spotPx = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        if (rec.launchPx > 0 && spotPx / rec.launchPx - 1 > cfg.maxRunupFromLaunch) return null;

        if (rec.createSlotBuyers.size > 8) return null;
        if (rec.biggestSellSol > 1.0) return null;
        if (rec.creatorBuySol > 6) return null;
        if (rec.firstOutsideBuySol < 0.1) return null;
        if (rec.prints.length < cfg.minPrints) return null;
        if (liveHolders(rec) < cfg.minHolders) return null;

        const newest = rec.prints[rec.prints.length - 1];
        if (newest === undefined || !newest.buy) return null;
        const flow10 = netFlowOver(rec, now, 10);
        if (flow10 < cfg.minNetFlow10Sol) return null;
        if (spanReturn(rec, now, 10) <= 0) return null;
        if (buyerBreadth(rec, now, 30) < cfg.minBuyers30) return null;
        return { mint, score: flow10 - 100, flow10, trancheSol: cfg.tier2TrancheSol, secondLeg: false, tier2: true };
      }

      const candidates: Candidate[] = [];
      for (const mint of traded) {
        const cand = screen(mint) ?? screenTier2(mint);
        if (cand !== null) candidates.push(cand);
      }
      // Strongest inflow first; mint order breaks ties so the
      // choice never depends on map iteration luck.
      candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

      let freeSol = Number(state.freeCashLamports()) / LAMPORTS_PER_SOL;
      let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, trade] of trades) {
        const chainCost = Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS_PER_SOL;
        exposure += Math.max(trade.spentSol, chainCost);
      }

      if (scale > 0 && !entriesHalted) {
        // ---- first tranches, strongest candidate first ----
        for (const cand of candidates) {
          if (orders.length >= orderCap || slotsFree <= 0) break;
          const capSol = Number(state.maxBuyLamports(cand.mint)) / LAMPORTS_PER_SOL;
          const amount = Math.min(capSol * 0.97, cand.trancheSol * scale, cfg.maxExposureSol - exposure, freeSol - txFeeSol);
          if (amount < cfg.minBuySol) continue;
          orders.push({
            side: 'buy', mint: cand.mint,
            quote_lamports: BigInt(Math.floor(amount * LAMPORTS_PER_SOL)),
            max_slippage_bps: cfg.entrySlippageBps,
          });
          freeSol -= amount + txFeeSol;
          exposure += amount;
          slotsFree -= 1;
          coinFor(cand.mint).attempts += 1;
          trades.set(cand.mint, {
            entrySlot: now, spentSol: amount, addRung: 0, peakValueSol: 0,
            markValueSol: 0, rung1Done: false, rung2Done: false, rung0Done: false,
            closing: false, confirmed: false, secondLeg: cand.secondLeg, tier2: cand.tier2,
          });
        }

        // ---- confirmation adds and steady accumulation ----
        // Two gated steps (gain clears confirm1, then confirm2),
        // then steady accumulation toward the stake goal while
        // gain and inflow hold up. Every ask is the full
        // remaining distance to the goal; the harness's 1%-of-
        // reserve batch cap is what paces the fills.
        for (const [mint, trade] of trades) {
          if (orders.length >= orderCap) break;
          if (!trade.confirmed || trade.closing || pendingMints.has(mint)) continue;
          const held = state.positions.get(mint);
          const curve = state.curves.get(mint);
          if (held === undefined || curve === undefined || curve.complete) continue;
          const cost = Number(held.cost_lamports) / LAMPORTS_PER_SOL;
          const gain = cost > 0 ? trade.markValueSol / cost - 1 : 0;
          const recentFlow = netFlowOver(coinFor(mint), now, 10);
          const goal = stakeGoal(cfg, gain, scale, trade.secondLeg, heatGoalMult(now));

          // Add sizing, in order: the first confirmation step
          // fires when gain clears its bar (marginal-tier
          // trades face the harder bar); after that, the
          // second step needs the higher bar; outside those
          // steps the trade simply accumulates toward its goal
          // while gain and inflow stay healthy.
          const firstBar = trade.tier2 ? cfg.tier2ConfirmGain : cfg.confirm1Gain;
          let desired = 0;
          if (trade.addRung === 0) {
            if (gain >= firstBar) desired = cfg.confirm1Sol;
          } else if (gain >= cfg.confirm2Gain) {
            desired = cfg.confirm2Sol;
          }
          if (desired <= 0) {
            const gainFloor = trade.tier2 ? cfg.tier2ConfirmGain : cfg.accumMinGain;
            const stillHealthy = gain >= gainFloor && recentFlow >= cfg.accumMinFlow10Sol && trade.spentSol < goal;
            if (stillHealthy) desired = goal - trade.spentSol;
          }
          if (desired <= 0) continue;

          // The ask is the full remaining distance, clipped by
          // the harness batch cap, the governor scale, the
          // goal itself, total exposure, and free cash.
          const batchCapSol = Number(state.maxBuyLamports(mint)) / LAMPORTS_PER_SOL;
          const buySol = Math.min(batchCapSol * 0.97, desired * scale, goal - trade.spentSol, cfg.maxExposureSol - exposure, freeSol - txFeeSol);
          if (buySol < cfg.minBuySol) continue;
          orders.push({
            side: 'buy', mint,
            quote_lamports: BigInt(Math.floor(buySol * LAMPORTS_PER_SOL)),
            max_slippage_bps: cfg.topUpSlippageBps,
          });
          freeSol -= buySol + txFeeSol;
          exposure += buySol;
          trade.spentSol += buySol;
          trade.addRung += 1;
        }
      }

      // ---- pacing probes for the 20-coin round-trip bar ----
      // Real trades bank most trips; probes top the count up on
      // deep, liquid curves where a tiny buy/sell pair costs
      // little more than its two transaction fees. The goal is
      // paced linearly across the window so the bar is never
      // left to a last-minute scramble.
      function pickProbe(): Pubkey | null {
        let best: Pubkey | null = null;
        let bestRq = 0;
        for (const mint of traded) {
          const blocked = trades.has(mint) || probes.has(mint) || pendingMints.has(mint) || state.positions.has(mint) || bankedTrips.has(mint);
          if (blocked) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
          if (rq < PACING.probeMinRealQuoteSol) continue;
          if (rq > bestRq) { bestRq = rq; best = mint; }
        }
        return best;
      }

      const pacingArmed = probes.size === 0 && slotsFree > 0 && firstEventTime !== null && lastEventTime !== null;
      if (pacingArmed) {
        const elapsed = lastEventTime! - firstEventTime!;
        const pace = Math.min(1, elapsed / cfg.paceHorizonSecs);
        if (bankedTrips.size < Math.ceil(cfg.roundTripGoal * pace)) {
          const best = pickProbe();
          if (best !== null && orders.length < orderCap && freeSol >= cfg.probeBuySol + 2 * txFeeSol) {
            orders.push({
              side: 'buy', mint: best,
              quote_lamports: BigInt(Math.floor(cfg.probeBuySol * LAMPORTS_PER_SOL)),
              max_slippage_bps: PACING.probeBuySlippageBps,
            });
            probes.add(best);
          }
        }
      }
      // Every push above is guarded by the per-batch cap; this
      // invariant turns a future edit's mistake into a loud local
      // failure instead of a rejected graded run.
      if (orders.length > orderCap) throw new Error(`order cap invariant violated: ${orders.length} > ${orderCap}`);
      return orders;
    },
  };
}
