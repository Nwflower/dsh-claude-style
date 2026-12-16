// packages/contracts/src/package.ts
var PACKAGE_NAME = "dsh-claude-style";

// packages/contracts/src/prices.ts
var CURRENCY_CNY = "CNY";
var CURRENCY_USD = "USD";
var CURRENCY_SYMBOL = {
  [CURRENCY_CNY]: "\xA5",
  [CURRENCY_USD]: "$"
};
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var formatters = /* @__PURE__ */ new Map();
function formatter(timeZone) {
  let held = formatters.get(timeZone);
  if (held === void 0) {
    held = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    });
    formatters.set(timeZone, held);
  }
  return held;
}
function clockAt(atMs, timeZone) {
  if (!Number.isFinite(atMs)) return null;
  let parts;
  try {
    parts = formatter(timeZone).formatToParts(new Date(atMs));
  } catch {
    return null;
  }
  let weekdayText = "";
  let yearText = "";
  let monthText = "";
  let dayText = "";
  let hourText = "";
  let minuteText = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    switch (part.type) {
      case "weekday":
        weekdayText = part.value;
        break;
      case "year":
        yearText = part.value;
        break;
      case "month":
        monthText = part.value;
        break;
      case "day":
        dayText = part.value;
        break;
      case "hour":
        hourText = part.value;
        break;
      case "minute":
        minuteText = part.value;
        break;
    }
  }
  const weekday = WEEKDAYS.indexOf(weekdayText);
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (weekday < 0 || !Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day) || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  const pad = (value) => value < 10 ? `0${value}` : String(value);
  return { weekday, date: `${year}-${pad(month)}-${pad(day)}`, minutes: hour * 60 + minute };
}
function clockMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (match === null) return Number.NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}
var MINUTE_CACHE_LIMIT = 4096;
var compiledSchedules = /* @__PURE__ */ new WeakMap();
function compileSchedule(schedule) {
  const cached = compiledSchedules.get(schedule);
  if (cached !== void 0 && cached.timeZone === schedule.timeZone && cached.holidayZone === schedule.holidayZone && cached.peakDaysRef === schedule.peakDays && cached.peakDaysLen === schedule.peakDays.length && cached.holidaysRef === schedule.holidays && cached.holidaysLen === schedule.holidays.length && cached.windowsRef === schedule.peakWindows && cached.windowsLen === schedule.peakWindows.length) {
    return cached;
  }
  let peakDaysMask = 0;
  for (let i = 0; i < schedule.peakDays.length; i++) {
    const day = schedule.peakDays[i];
    if (Number.isInteger(day) && day >= 0 && day <= 6) peakDaysMask |= 1 << day;
  }
  const windows = [];
  for (let i = 0; i < schedule.peakWindows.length; i++) {
    const window = schedule.peakWindows[i];
    const start = clockMinutes(window.start);
    const end = clockMinutes(window.end);
    if (Number.isFinite(start) && Number.isFinite(end)) windows.push({ start, end });
  }
  const next = {
    timeZone: schedule.timeZone,
    holidayZone: schedule.holidayZone,
    peakDaysRef: schedule.peakDays,
    peakDaysLen: schedule.peakDays.length,
    peakDaysMask,
    holidaysRef: schedule.holidays,
    holidaysLen: schedule.holidays.length,
    holidays: new Set(schedule.holidays),
    windowsRef: schedule.peakWindows,
    windowsLen: schedule.peakWindows.length,
    windows,
    minuteCache: /* @__PURE__ */ new Map()
  };
  compiledSchedules.set(schedule, next);
  return next;
}
function isPeak(atMs, schedule) {
  if (!Number.isFinite(atMs)) return false;
  const compiled = compileSchedule(schedule);
  if (compiled.peakDaysMask === 0 || compiled.windows.length === 0) return false;
  const bucket = Math.floor(atMs / 6e4);
  const known = compiled.minuteCache.get(bucket);
  if (known !== void 0) return known;
  const result = computePeak(bucket * 6e4, compiled);
  if (compiled.minuteCache.size >= MINUTE_CACHE_LIMIT) {
    const oldest = compiled.minuteCache.keys().next().value;
    if (oldest !== void 0) compiled.minuteCache.delete(oldest);
  }
  compiled.minuteCache.set(bucket, result);
  return result;
}
function computePeak(atMs, compiled) {
  const clock = clockAt(atMs, compiled.timeZone);
  if (clock === null || (compiled.peakDaysMask & 1 << clock.weekday) === 0) return false;
  if (compiled.holidays.size > 0) {
    const holiday = compiled.holidayZone === compiled.timeZone ? clock : clockAt(atMs, compiled.holidayZone);
    if (holiday !== null && compiled.holidays.has(holiday.date)) return false;
  }
  for (let i = 0; i < compiled.windows.length; i++) {
    const { start, end } = compiled.windows[i];
    if (start < end ? clock.minutes >= start && clock.minutes < end : start > end && (clock.minutes >= start || clock.minutes < end)) {
      return true;
    }
  }
  return false;
}
function bareModelId(modelId) {
  const raw = modelId.trim().toLowerCase();
  if (raw === "") return null;
  return raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
}
var CATALOG_SUFFIXES = ["-high", "-low", "-fast", "-sg", "-256k", "-128k", "-1m", "-32k", "-200k", "-flex"];
var documentPriceCaches = /* @__PURE__ */ new WeakMap();
function priceCacheFor(document) {
  const cached = documentPriceCaches.get(document);
  if (cached !== void 0 && cached.modelsRef === document.models && cached.aliasesRef === document.aliases && cached.catalogRef === document.catalog && cached.catalogCnyRef === document.catalogCny && cached.usdToCny === document.usdToCny) {
    return cached;
  }
  const next = {
    modelsRef: document.models,
    aliasesRef: document.aliases,
    catalogRef: document.catalog,
    catalogCnyRef: document.catalogCny,
    usdToCny: document.usdToCny,
    cny: /* @__PURE__ */ new Map(),
    usd: /* @__PURE__ */ new Map()
  };
  documentPriceCaches.set(document, next);
  return next;
}
function hasCatalogEntry(document, id, currency) {
  if (currency === "CNY" && document.catalogCny !== void 0 && Object.hasOwn(document.catalogCny, id)) return true;
  return document.catalog !== void 0 && Object.hasOwn(document.catalog, id);
}
function catalogIdFor(document, bare, currency) {
  if (document.catalog === void 0 && (currency !== "CNY" || document.catalogCny === void 0)) return null;
  if (Object.hasOwn(document.aliases, bare)) {
    const alias = document.aliases[bare];
    if (hasCatalogEntry(document, alias, currency)) return alias;
  }
  if (hasCatalogEntry(document, bare, currency)) return bare;
  for (let i = 0; i < CATALOG_SUFFIXES.length; i++) {
    const suffix = CATALOG_SUFFIXES[i];
    if (bare.endsWith(suffix) && bare.length > suffix.length) {
      const stripped = bare.slice(0, -suffix.length);
      if (hasCatalogEntry(document, stripped, currency)) return stripped;
    }
  }
  return null;
}
function priceFor(document, modelId, currency) {
  const cache = priceCacheFor(document);
  const table = currency === "CNY" ? cache.cny : cache.usd;
  if (table.has(modelId)) return table.get(modelId);
  let resolved;
  const bare = bareModelId(modelId);
  if (bare !== null) {
    const officialId = Object.hasOwn(document.models, bare) ? bare : Object.hasOwn(document.aliases, bare) && Object.hasOwn(document.models, document.aliases[bare]) ? document.aliases[bare] : null;
    if (officialId !== null) {
      resolved = document.models[officialId]?.[currency];
    } else {
      const catalogId = catalogIdFor(document, bare, currency);
      if (catalogId !== null) {
        const published = currency === "CNY" && document.catalogCny !== void 0 && Object.hasOwn(document.catalogCny, catalogId) ? document.catalogCny[catalogId] : void 0;
        const raw = published ?? (document.catalog !== void 0 && Object.hasOwn(document.catalog, catalogId) ? document.catalog[catalogId] : "");
        const parts = raw.split(" ").map(Number);
        if (parts.length === 3 && parts.every((value) => Number.isFinite(value) && value >= 0) && (parts[0] !== 0 || parts[2] !== 0)) {
          const rate2 = published !== void 0 ? 1 : currency === "CNY" ? document.usdToCny ?? 7.2 : 1;
          const tier = { cacheHit: parts[1] * rate2, cacheMiss: parts[0] * rate2, output: parts[2] * rate2 };
          resolved = { offPeak: tier, peak: tier };
        }
      }
    }
  }
  if (table.size < MINUTE_CACHE_LIMIT) table.set(modelId, resolved);
  return resolved;
}
function costMicro(usage, tier) {
  const count2 = (value) => Number.isFinite(value) && value > 0 ? value : 0;
  const cost = count2(usage.input) * tier.cacheMiss + count2(usage.cacheRead) * tier.cacheHit + count2(usage.cacheWrite) * tier.cacheMiss + count2(usage.output) * tier.output;
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

// packages/contracts/src/billing-table.ts
function splitBillingRow(entry) {
  const parts = entry.split("|");
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? "", parts[3] ?? ""].map((part) => part.trim());
}
function parseBillingRow(entry) {
  const [model, input, cacheRead, output] = splitBillingRow(entry);
  if (model === "") return null;
  return { model, cacheMiss: rate(input), cacheHit: rate(cacheRead), output: rate(output) };
}
function rate(text) {
  if (text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
function parseBillingTable(entries) {
  const rows = [];
  for (const entry of entries) {
    const row = parseBillingRow(entry);
    if (row !== null) rows.push(row);
  }
  return rows;
}
var billingModelKey = bareModelId;
var RAW_MODEL_CACHE_LIMIT = 2048;
var billingIndexes = /* @__PURE__ */ new WeakMap();
function indexFor(rows) {
  const cached = billingIndexes.get(rows);
  if (cached !== void 0 && cached.length === rows.length && cached.first === rows[0] && cached.last === rows[rows.length - 1]) {
    return cached;
  }
  const byKey = /* @__PURE__ */ new Map();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowKey = billingModelKey(row.model);
    if (rowKey !== null && !byKey.has(rowKey)) byKey.set(rowKey, row);
  }
  const next = { length: rows.length, first: rows[0], last: rows[rows.length - 1], byKey, rawByModel: /* @__PURE__ */ new Map() };
  billingIndexes.set(rows, next);
  return next;
}
function billingRowFor(rows, modelId) {
  if (rows.length === 0) return null;
  const index = indexFor(rows);
  const hit = index.rawByModel.get(modelId);
  if (hit !== void 0) return hit;
  const key = billingModelKey(modelId);
  const found = key === null ? null : index.byKey.get(key) ?? null;
  if (index.rawByModel.size < RAW_MODEL_CACHE_LIMIT) index.rawByModel.set(modelId, found);
  return found;
}
function overlayBilling(rows, modelId, table) {
  const row = billingRowFor(rows, modelId);
  if (row === null) return table;
  const base = table ?? { cacheHit: 0, cacheMiss: 0, output: 0 };
  const tier = {
    cacheMiss: row.cacheMiss ?? base.cacheMiss,
    cacheHit: row.cacheHit ?? base.cacheHit,
    output: row.output ?? base.output
  };
  if (tier.cacheMiss === 0 && tier.cacheHit === 0 && tier.output === 0) return void 0;
  return tier;
}

// packages/engine/node/session-events.ts
function eventsOf(events) {
  return Array.isArray(events) ? events : null;
}
function unreadableLog(error) {
  const failure = error;
  return failure?.code === "SESSION_QUERY_CORRUPT_SESSION" || failure?.code === "SESSION_QUERY_SESSION_NOT_FOUND" ? failure : null;
}
function reportUnreadable(ctx, packageName, error, sessionId, label) {
  ctx.logger?.warn?.(`${packageName}: session ${sessionId} left out of ${label}: ${unreadableLog(error)?.message}`);
}
function releaseObservation(observation) {
  if (typeof observation.dispose === "function") {
    observation.dispose();
    return;
  }
  const symbol = observation[Symbol.dispose];
  if (typeof symbol === "function") symbol.call(observation);
}
async function readEvents(ctx, packageName, sessionId, label) {
  const query = ctx.get("sessionQuery");
  if (query === null || query === void 0) return null;
  try {
    if (typeof query.observeSession !== "function") return null;
    const observation = await query.observeSession(sessionId, { projectionMode: "none" });
    try {
      return eventsOf(observation.events);
    } finally {
      releaseObservation(observation);
    }
  } catch (error) {
    if (unreadableLog(error) === null) throw error;
    reportUnreadable(ctx, packageName, error, sessionId, label);
    return null;
  }
}

// packages/host/src/session-cost.ts
import { liveSessionOf } from "./host-services.js";
import { modelOf, usageOf } from "./usage-fold.js";
var KEPT_SESSIONS = 128;
var NO_BILLING = { rows: [], currency: null };
function billingKeyOf(billing) {
  return billing.currency === null ? "" : JSON.stringify([billing.currency, billing.rows]);
}
function billingRowsOf(entries, currency) {
  const rows = parseBillingTable(entries);
  return rows.length === 0 ? NO_BILLING : { rows, currency };
}
function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}
function usageOfSample(event) {
  const sample = usageOf(event);
  if (sample === void 0) return null;
  return {
    input: count(sample.inputTokens),
    output: count(sample.outputTokens),
    cacheRead: count(sample.cacheReadTokens),
    cacheWrite: count(sample.cacheWriteTokens)
  };
}
function sameUsage(settlement, usage) {
  return settlement.input === usage.input && settlement.output === usage.output && settlement.cacheRead === usage.cacheRead && settlement.cacheWrite === usage.cacheWrite;
}
function applyCostEvent(state, event, document, billing = NO_BILLING) {
  const type = event?.type;
  if (type === "llm/retry-started") {
    const turn2 = event.data?.turn;
    const step2 = event.data?.step;
    if (state.last !== null && state.last.turn === turn2 && state.last.step === step2) {
      return { ...state, last: null };
    }
    return state;
  }
  if (type !== "assistant/message" && type !== "assistant/attempt") return state;
  const usage = usageOfSample(event);
  if (usage === null) {
    const named = modelOf(event);
    return named === null || named === state.model ? state : { ...state, model: named };
  }
  const time = event.time;
  const model = modelOf(event) ?? state.model;
  if (typeof time !== "number" || !Number.isFinite(time)) return state;
  let cny = 0;
  let usd = 0;
  let partial = state.partial;
  let peakMemo = null;
  const tierAt = (price) => {
    if (price.offPeak === price.peak) return price.offPeak;
    if (peakMemo === null) peakMemo = isPeak(time, document.schedule);
    return peakMemo ? price.peak : price.offPeak;
  };
  const priced = (currency) => {
    const price = model === null ? void 0 : priceFor(document, model, currency);
    const tier = price === void 0 ? void 0 : tierAt(price);
    const overlaid = model === null || billing.currency !== null && billing.currency !== currency ? tier : overlayBilling(billing.rows, model, tier);
    if (overlaid === void 0) return null;
    return costMicro(usage, overlaid);
  };
  const cnyCost = priced("CNY");
  const usdCost = priced("USD");
  if (cnyCost === null || usdCost === null) partial = true;
  cny = cnyCost ?? 0;
  usd = usdCost ?? 0;
  const turn = event.data?.turn;
  const step = event.data?.step;
  const previous = state.last;
  const hasPosition = turn !== void 0 && step !== void 0;
  const replacing = hasPosition && previous !== null && previous.turn === turn && previous.step === step;
  const nextModel = modelOf(event) ?? state.model;
  if (replacing && previous !== null && sameUsage(previous, usage) && previous.cny === cny && previous.usd === usd && nextModel === state.model) {
    return state;
  }
  const takeBack = replacing && previous !== null ? previous : null;
  return {
    cny: Math.max(0, state.cny - (takeBack?.cny ?? 0) + cny),
    usd: Math.max(0, state.usd - (takeBack?.usd ?? 0) + usd),
    partial,
    last: hasPosition ? { turn, step, ...usage, cny, usd } : null,
    model: nextModel
  };
}
function foldSessionCost(events, document, billing = NO_BILLING) {
  let state = { cny: 0, usd: 0, partial: false, last: null, model: null };
  for (let i = 0; i < events.length; i++) state = applyCostEvent(state, events[i], document, billing);
  return state;
}
var STALE_MS = 1e4;
var CLOSED_STALE_MS = 5 * 6e4;
function nextSeqOf(events) {
  if (events.length === 0) return 0;
  const last = events[events.length - 1]?.seq;
  return typeof last === "number" && Number.isFinite(last) ? last + 1 : null;
}
function createSessionCost(ctx, prices) {
  const states = /* @__PURE__ */ new Map();
  const nextSeqs = /* @__PURE__ */ new Map();
  let liveBilling = NO_BILLING;
  let billingSignature = "";
  const touchedAt = /* @__PURE__ */ new Map();
  const pending = /* @__PURE__ */ new Map();
  let stopEvents = null;
  const offPriceChange = prices.onChange(() => {
    states.clear();
    nextSeqs.clear();
    touchedAt.clear();
    pending.clear();
  });
  function touchState(sessionId, state) {
    states.delete(sessionId);
    states.set(sessionId, state);
  }
  function trim() {
    while (states.size > KEPT_SESSIONS) {
      const oldest = states.keys().next().value;
      if (oldest === void 0 || oldest === "") break;
      states.delete(oldest);
      nextSeqs.delete(oldest);
      touchedAt.delete(oldest);
    }
  }
  function answer(state) {
    return { cny: state.cny, usd: state.usd, partial: state.partial, model: state.model };
  }
  function observe(sessionId, event) {
    const state = states.get(sessionId);
    if (state === void 0) return;
    const document = prices.document();
    if (document === null) return;
    const seq = typeof event?.seq === "number" && Number.isFinite(event.seq) ? event.seq : null;
    const expected = nextSeqs.get(sessionId) ?? null;
    if (seq !== null && expected !== null && seq < expected) return;
    const next = applyCostEvent(state, event, document, liveBilling);
    touchState(sessionId, next);
    nextSeqs.set(sessionId, seq !== null ? seq + 1 : null);
    touchedAt.set(sessionId, Date.now());
  }
  function ensure() {
    if (stopEvents !== null || typeof ctx.on !== "function") return;
    const off = ctx.on("session/event", (session, event) => {
      const id = typeof session?.id === "string" ? session.id : "";
      if (id !== "") observe(id, event);
    });
    stopEvents = typeof off === "function" ? off : () => {
    };
  }
  async function get(sessionId, billing = NO_BILLING) {
    prices.ensure();
    const signature = billing === liveBilling ? billingSignature : billingKeyOf(billing);
    if (signature !== billingSignature) {
      billingSignature = signature;
      liveBilling = billing;
      states.clear();
      nextSeqs.clear();
      touchedAt.clear();
      pending.clear();
    }
    const document = prices.document();
    const held = states.get(sessionId);
    const touched = touchedAt.get(sessionId);
    const live = liveSessionOf(ctx, sessionId);
    if (held !== void 0) {
      const liveSeq = typeof live?.seq === "number" && Number.isFinite(live.seq) ? live.seq : null;
      const expected = nextSeqs.get(sessionId) ?? null;
      if (live !== null && liveSeq !== null && expected !== null) {
        if (liveSeq === expected) {
          touchState(sessionId, held);
          touchedAt.set(sessionId, Date.now());
          return answer(held);
        }
        if (liveSeq > expected && typeof live.snapshotEvents === "function" && document !== null) {
          let state = held;
          for (const event of live.snapshotEvents(expected)) {
            state = applyCostEvent(state, event, document, liveBilling);
          }
          touchState(sessionId, state);
          nextSeqs.set(sessionId, liveSeq);
          touchedAt.set(sessionId, Date.now());
          return answer(state);
        }
      } else if (touched !== void 0) {
        const ttl = stopEvents !== null && live === null ? CLOSED_STALE_MS : STALE_MS;
        if (Date.now() - touched < ttl) {
          touchState(sessionId, held);
          return answer(held);
        }
      }
    }
    const running = pending.get(sessionId);
    if (running !== void 0 && billingKeyOf(running.billing) === signature) return running.work;
    if (document === null) return null;
    const work = readEvents(ctx, PACKAGE_NAME, sessionId, "the session cost").then((events) => {
      if (events === null) return null;
      const state = foldSessionCost(events, document, billing);
      if (pending.get(sessionId)?.work !== work) return answer(state);
      touchState(sessionId, state);
      nextSeqs.set(sessionId, nextSeqOf(events));
      touchedAt.set(sessionId, Date.now());
      trim();
      return answer(state);
    }).finally(() => {
      if (pending.get(sessionId)?.work === work) pending.delete(sessionId);
    });
    pending.set(sessionId, { billing, work });
    return work;
  }
  return {
    ensure,
    get,
    dispose() {
      offPriceChange();
      if (stopEvents !== null) stopEvents();
      stopEvents = null;
      states.clear();
      nextSeqs.clear();
      touchedAt.clear();
      pending.clear();
    }
  };
}
export {
  NO_BILLING,
  applyCostEvent,
  billingKeyOf,
  billingRowsOf,
  createSessionCost,
  foldSessionCost
};
