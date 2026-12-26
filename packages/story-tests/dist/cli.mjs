#!/usr/bin/env node

// src/cli.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";

// src/cases.ts
var REF = /\bAC\d+(?:\.\d+)*\b/g, TYPES = /^(positive|negative|boundary|edge|security|non-functional)$/, list = (x) => (Array.isArray(x) ? x : typeof x == "string" ? x.split(/\n|;\s/) : []).map((s) => String(s).trim()).filter(Boolean);
function fill(c, i) {
  return { id: c.id || `TC${String(i + 1).padStart(2, "0")}`, title: c.title ?? "", type: c.type ?? "positive", priority: c.priority ?? "P2", preconditions: c.preconditions ?? [], steps: c.steps ?? [], expected: c.expected ?? "", covers: c.covers ?? [] };
}
function fromJson(text) {
  let raw = JSON.parse(text), rows = Array.isArray(raw) ? raw : raw.cases;
  if (!Array.isArray(rows)) throw new Error('expected a list of test cases, or an object with "cases"');
  let w = Array.isArray(raw) ? void 0 : raw.waiting, waiting = w && typeof w == "object" && !Array.isArray(w) ? Object.fromEntries(Object.entries(w).map(([k, v]) => [k, String(v)])) : {};
  return { cases: rows.map((r, i) => {
    if (typeof r != "object" || r === null) throw new Error(`case ${i + 1} is not an object`);
    return fill({ id: r.id ? String(r.id) : "", title: String(r.title ?? ""), type: String(r.type ?? "positive").toLowerCase(), priority: String(r.priority ?? "P2"), preconditions: list(r.preconditions), steps: list(r.steps), expected: list(r.expected ?? "").join(`
`), covers: list(r.covers ?? r.traces).flatMap((s) => s.match(REF) ?? [s]) }, i);
  }), waiting };
}
function fromGherkin(text) {
  let out = [], tags = [], at = "";
  for (let raw of text.split(/\r?\n/)) {
    let l = raw.trim();
    if (l.startsWith("@")) {
      tags.push(...l.split(/\s+/).map((t) => t.slice(1)));
      continue;
    }
    let s = l.match(/^Scenario(?: Outline)?:\s*(.*)$/i);
    if (s) {
      let id = tags.find((t) => /^TC\w+$/i.test(t));
      out.push({ ...id && { id }, title: s[1], type: tags.find((t) => TYPES.test(t)) ?? "positive", priority: tags.find((t) => /^P\d$/.test(t)) ?? "P2", covers: tags.filter((t) => /^AC\d+(\.\d+)*$/i.test(t)).map((t) => t.toUpperCase()), preconditions: [], steps: [] }), tags = [], at = "";
      continue;
    }
    if (/^(Feature|Background|Rule):/i.test(l)) {
      tags = [];
      continue;
    }
    let step = l.match(/^(Given|When|Then|And|But|\*)\s+(.*)$/i), cur = out.at(-1);
    step && cur ? (/^(given|when|then)$/i.test(step[1]) && (at = step[1].toLowerCase()), at === "given" ? cur.preconditions.push(step[2]) : at === "then" ? cur.expected = [cur.expected, step[2]].filter(Boolean).join(`
`) : cur.steps.push(step[2])) : cur && /^\|/.test(l) && cur.steps.push(l);
  }
  return out.map(fill);
}
function csvRows(text) {
  let rows = [[]], cell2 = "", quoted = !1;
  for (let i = 0; i < text.length; i++) {
    let ch = text[i];
    quoted ? ch !== '"' ? cell2 += ch : text[i + 1] === '"' ? (cell2 += '"', i++) : quoted = !1 : ch === '"' ? quoted = !0 : ch === "," ? (rows.at(-1).push(cell2), cell2 = "") : ch === `
` ? (rows.at(-1).push(cell2), cell2 = "", rows.push([])) : ch !== "\r" && (cell2 += ch);
  }
  return rows.at(-1).push(cell2), rows.filter((r) => r.some((c) => c.trim()));
}
function fromCsv(text) {
  let [head, ...rows] = csvRows(text.replace(/^\uFEFF/, "")), col = (re2) => (head ?? []).findIndex((h) => re2.test(h.trim())), c = { id: col(/^(test ?(case )?)?id$/i), title: col(/^(title|summary|name|test case)$/i), type: col(/^type$/i), pri: col(/^priority$/i), pre: col(/^precondition/i), steps: col(/^(steps?|action|test steps?)$/i), exp: col(/^expected/i), ref: col(/^(references?|refs|requirements?|covers|labels)$/i) };
  if (c.title < 0 || c.steps < 0) throw new Error("the CSV needs a title column and a steps column");
  let get = (r, i) => i < 0 ? "" : (r[i] ?? "").trim(), out = [];
  for (let r of rows) {
    let same = !get(r, c.title) && out.at(-1), steps = get(r, c.steps).split(`
`).map((s) => s.replace(/^\d+[.)]\s*/, "").trim()).filter(Boolean);
    if (same) {
      same.steps.push(...steps), same.expected = [same.expected, get(r, c.exp)].filter(Boolean).join(`
`);
      continue;
    }
    let refs = head.flatMap((h, i) => /^(references?|refs|requirements?|covers|labels)$/i.test(h.trim()) ? [get(r, i)] : []).join(" "), type = [get(r, c.type).toLowerCase(), ...refs.split(/\s+/)].find((t) => TYPES.test(t));
    out.push({ id: get(r, c.id), title: get(r, c.title), type: type ?? "", priority: get(r, c.pri) || "P2", preconditions: list(get(r, c.pre)), steps, expected: get(r, c.exp), covers: refs.match(REF) ?? [] });
  }
  return out.map(fill);
}
function readCases(name, text) {
  return /\.feature$/i.test(name) ? { cases: fromGherkin(text), waiting: Object.fromEntries([...text.matchAll(/^# Waiting (AC[\d.]+): (.+)$/gm)].map((m) => [m[1], m[2]])) } : /\.csv$/i.test(name) ? { cases: fromCsv(text), waiting: {} } : fromJson(text);
}

// src/limits.ts
var WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, once: 1, twice: 2 }, N = String.raw`(?:(?<=^|[\s:([])[-−])?(?:(?:₹|\$|€|£|Rs\.?|INR|USD|EUR)\s?)?(?:\d[\d,]*(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b\s?%?`, L = String.raw`(?<![\w.,/:#@+]|[^\d\s(\[]-)`, R = String.raw`(?![\w/:]|[.,-]\d|-\d)`, UNIT = String.raw`(?:\s*-?\s*(?!to\b|and\b|or\b|for\b|per\b|in\b|if\b|is\b|are\b|when\b|then\b|with\b|on\b|at\b|of\b|from\b|inclusive\b|before\b|after\b|results?\sand\b)((?:[A-Za-z][\w'’-]*\s+){0,3}?(?:characters?|chars?|letters?|digits?|symbols?|bytes?|[KMGT]i?B|seconds?|minutes?|hours?|days?|weeks?|months?|years?|items?|attempts?|times)\b|[A-Za-z][\w'’-]*))?`, re = (s) => new RegExp(s.replace(/\bN\b/g, `(${N})`).replace(/<L>/g, L).replace(/<R>/g, R).replace(/<U>/g, UNIT).replace(/ /g, String.raw`\s+`), "gi"), NOT = String.raw`\b(?:can'?t|cannot|can not|won'?t|mustn'?t|shouldn'?t|must not|should not|may not|not|no|never)`, both = (m) => ({ min: m[1], max: m[2], unit: m[3] }), PATTERNS = [
  // --- ranges
  [re(String.raw`\bminimum(?: length)?(?: of| is|:)? N${UNIT},?(?: and)?(?: an?)? maximum(?: length)?(?: of| is|:)? N<R><U>`), (m) => ({ min: m[1], max: m[3], unit: m[4] ?? m[2] })],
  [re(String.raw`\bat least N${UNIT},?(?: and| but)?(?: at most| no more than| not more than| up to| less than or equal to) N<R><U>`), (m) => ({ min: m[1], max: m[3], unit: m[4] ?? m[2] })],
  [re(String.raw`\b(?:between|from) N(?:\s*(?:-|–|—)\s*| to | and | through )N<R><U>`), both],
  [re(String.raw`(?<!\d[-–])<L>N(?:\s*[-–—]\s*| to )N<R><U>`), (m) => {
    let next = m.input.slice(m.index + m[0].length, m.index + m[0].length + 2);
    return m[3] || /^\s*([).,;\]]|per?|in|$)/.test(next) || /\b(range|valid|values?|percent)\b/i.test(m.input) ? both(m) : void 0;
  }],
  [re(String.raw`\bfrom N${UNIT} to N<R><U>`), (m) => ({ min: m[1], max: m[3], unit: m[4] ?? m[2] })],
  // --- "not less than" is a lower limit, "not more than" an upper one. These come before the plain forms.
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:less|fewer|shorter|smaller|lower|younger|earlier) than N<R><U>`), (m) => ({ min: m[1], unit: m[2] })],
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:below|under) N<R><U>`), (m) => ({ min: m[1], unit: m[2] })],
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:exceed|(?:longer|larger|greater|more|higher|bigger|later|older) than|over|above) N<R><U>`), (m) => ({ max: m[1], unit: m[2] })],
  // --- upper limits
  [re(String.raw`\bmax(?:imum)? number of ([a-z]+)[^.;]{0,80}? (?:is|:) N<R>`), (m) => ({ max: m[2], unit: m[1] })],
  [re(String.raw`\bmax(?:imum)?(?: \w+)? (?:of|for|that|allowed|a|an|the)\b[^.;,\d]{0,60}? is N<R><U>`), (m) => ({ max: m[1], unit: m[2] })],
  [re(String.raw`\bmin(?:imum)?(?: \w+)? (?:of|for|that|allowed|a|an|the)\b[^.;,\d]{0,60}? is N<R><U>`), (m) => ({ min: m[1], unit: m[2] })],
  [re(String.raw`\bafter N (?:failed|unsuccessful|incorrect|wrong|invalid|bad)(?: \w+){0,3}?(?: attempts?| tries| logins?| entries)?\b`), (m) => ({ max: m[1], unit: "failed attempts", kind: "attempts" })],
  [re(String.raw`\bN (?:failed|unsuccessful|incorrect|wrong|invalid) (?:\w+ ){0,2}(?:attempts?|tries|logins?)`), (m) => ({ max: m[1], unit: "failed attempts", kind: "attempts" })],
  [re(String.raw`\b(?:up to|at most|as many as|as long as|as much as|less than or equal to|limited to|maximum of|limit of|limit is|limit to|capped at|cut to|cap of|upper limit of) (?:a |the )?(?:total of |maximum of |maximum )?N<R><U>`), (m) => ({ max: m[1], unit: m[2] })],
  [re(String.raw`\bmax(?:imum|\.)?(?: [\w-]+){0,3}?(?: is| of|:| =| are)? N<R><U>`), (m) => ({ max: m[1], unit: m[2] ?? (/\blength|character/i.test(m[0]) ? "characters" : void 0) })],
  [re(String.raw`<L>N<U>(?: or| and) (?:fewer|less|below|under|lower|younger)\b`), (m) => ({ max: m[1], unit: m[2] })],
  [re(String.raw`<L>N${UNIT}(?: in length| long)?(?:\s*\(?(?:max(?:imum)?)\)?|\s+at (?:the )?most|\s+limit)\b`), (m) => ({ max: m[1], unit: m[2] })],
  // --- lower limits
  [re(String.raw`\b(?:at least|no less than|no fewer than|not less than|minimum of|min(?:imum|\.)?(?: [\w-]+){0,2}?(?: is| of|:| =)?|greater than or equal to|at minimum) N<R><U>`), (m) => ({ min: m[1], unit: m[2] ?? (/\blength/i.test(m[0]) ? "characters" : void 0) })],
  [re(String.raw`<L>N<U>(?: or| and) (?:more|above|over|older|longer|greater|higher|later|up)\b`), (m) => ({ min: m[1], unit: m[2] })],
  [re(String.raw`<L>N${UNIT}(?:\s*\(?(?:min(?:imum)?)\)?|\s+at (?:the )?least)\b`), (m) => ({ min: m[1], unit: m[2] })],
  // --- limits that leave the number itself out
  [re(String.raw`\b(?:less|fewer|shorter|lower|smaller|younger) than N<R><U>`), (m) => ({ maxUnder: m[1], unit: m[2] })],
  [re(String.raw`\b(?:under|below) N<R><U>`), (m) => ({ maxUnder: m[1], unit: m[2] })],
  [re(String.raw`\b(?:more|greater|longer|larger|higher|older|bigger) than N<R><U>`), (m) => ({ minOver: m[1], unit: m[2] })],
  [re(String.raw`\b(?:over|above) N<R><U>`), (m) => ({ minOver: m[1], unit: m[2] })],
  // --- time
  [re(String.raw`\b(?:expires?|expired|lock(?:s|ed)?|block(?:s|ed)?|valid|available|active|logged out|signed out|times? out|deleted|cancell?ed)(?: \w+){0,3}? (?:after|in|for|within) N ((?:second|minute|hour|day|week|month|year)s?)\b`), (m) => ({ max: m[1], unit: m[2], kind: "time" })],
  [re(String.raw`\b(?:within|after)(?: the)?(?: next| first| last)? N ((?:second|minute|hour|day|week|month|year)s?)\b`), (m) => ({ max: m[1], unit: m[2], kind: "time" })],
  // --- exact sizes and single use
  [re(String.raw`\bexactly N<R><U>`), (m) => ({ min: m[1], max: m[1], unit: m[2] })],
  [re(String.raw`(?<!\b(?:first|last|next|previous|every) )<L>N(?:-|\s)(digits?|characters?|letters?)\b`), (m) => ({ min: m[1], max: m[1], unit: m[2] })],
  [re(String.raw`\bonly N (?!of\b|and\b|or\b|to\b)([a-z]+)`), (m) => ({ max: m[1], unit: m[2] })],
  [re(String.raw`<L>N ([a-z]+)(?: \w+){0,2}? per (?:\w+)`), (m) => ({ max: m[1], unit: m[2] })],
  [/\b(?:only|just|at most|no more than|be used) (once|twice)\b/gi, (m) => ({ max: m[1], unit: "times" })]
], LENGTH = /\b(characters?|chars?|letters?|digits?|symbols?|bytes?)\b/i, TIME = /\b(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b/i, SIZE = /^[KMGT]i?B$/i, VALUE = /^(percent|[KMGT]i?B|points?|kg|km|cm|mm|degrees?|px|inclusive|or|and|as|if|when|the|a|an|it|this|that|will|can|must|are|is|was|has|have|which|who|does|do|long|in|before|unless|because|so|but|than|not|only|also|each|every|you|we|i|they|please)$/i;
function findLimits(text) {
  text = text.replace(/[’‘]/g, "'");
  let rest = text, out = [];
  for (let [pattern, build] of PATTERNS) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(rest); m; m = pattern.exec(rest)) {
      let b = build(m);
      if (!b) continue;
      let parts = [b.min, b.max, b.minOver, b.maxUnder].filter((x) => x !== void 0), value = (s) => s === void 0 ? void 0 : WORDS[s.trim().toLowerCase()] ?? (/^[-−]/.test(s) ? -1 : 1) * Number(s.replace(/[^\d.]|\.(?!\d)/g, "")), decimals = Math.max(...parts.map((p) => p.match(/\.(\d+)/)?.[1]?.length ?? 0)), unit = (b.unit ?? "").trim(), over = value(b.minOver), under = value(b.maxUnder), smooth = TIME.test(unit) || SIZE.test(unit), step = smooth ? 0 : 10 ** -decimals, min = over === void 0 ? value(b.min) : over + step, max = under === void 0 ? value(b.max) : under - step;
      if ([min, max].some((x) => x !== void 0 && !Number.isFinite(x)) || min !== void 0 && max !== void 0 && min > max) continue;
      let sign = parts.join(" ").match(/₹|\$|€|£|Rs\.?|INR|USD|EUR|%/i)?.[0] ?? "";
      VALUE.test(unit) && !/^(percent|[KMGT]i?B|points?|kg|km|cm|mm|degrees?|px)$/i.test(unit) && (unit = ""), sign && sign !== "%" && (unit = ""), /^(one|1)$/i.test(b.max?.trim() ?? "") && /^[a-z]+[^s]$/.test(unit) && (unit += "s");
      let kind = b.kind ?? (sign ? "value" : LENGTH.test(unit) ? "length" : TIME.test(unit) ? "time" : unit === "" || VALUE.test(unit) ? "value" : "count");
      out.push({ kind, ...min !== void 0 && { min }, ...max !== void 0 && { max }, ...smooth && (over ?? under) !== void 0 && { open: !0 }, unit, sign, decimals, text: m[0].trim(), index: m.index }), rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
  }
  out.sort((a, b) => a.index - b.index);
  for (let i = 0; i + 1 < out.length; i++) {
    let a = out[i], b = out[i + 1], gap = text.slice(a.index + a.text.length, b.index);
    if (a.max === void 0 == (b.max === void 0) || a.min === void 0 == (b.min === void 0) || gap.length > 25 || /[.;]/.test(gap) || a.unit && b.unit && a.unit.toLowerCase() !== b.unit.toLowerCase()) continue;
    let min = a.min ?? b.min, max = a.max ?? b.max;
    min > max || out.splice(i, 2, { ...a, kind: a.unit ? a.kind : b.kind, min, max, unit: a.unit || b.unit, sign: a.sign || b.sign, decimals: Math.max(a.decimals, b.decimals), text: text.slice(a.index, b.index + b.text.length).trim() });
  }
  return out;
}
function edges(l) {
  let smooth = l.kind === "time" || SIZE.test(l.unit), step = 10 ** -l.decimals, out = [], add = (value, ok, which, label) => {
    let v = Number(value.toFixed(l.decimals));
    out.push({ value: v, ok, which, label: label ? `${label} ${show(v, l)}` : show(v, l) });
  };
  return l.min !== void 0 && (smooth ? (add(l.min, !1, "below", l.open ? "exactly" : "just under"), add(l.min, !0, "min", l.open ? "just over" : "exactly")) : ((l.kind === "value" || l.min > 0) && add(l.min - step, !1, "below"), add(l.min, !0, "min"))), l.max !== void 0 && (smooth ? (add(l.max, !0, "max", l.open || l.kind === "time" ? "just under" : "exactly"), add(l.max, !1, "above", l.open ? "exactly" : "just over")) : (l.max !== l.min && add(l.max, !0, "max"), add(l.max + step, !1, "above"))), out;
}
function show(value, l) {
  let n = value.toLocaleString(/₹|Rs|INR/i.test(l.sign) ? "en-IN" : "en-US", { minimumFractionDigits: l.decimals, useGrouping: Math.abs(value) >= 1e3 });
  if (l.sign === "%") return `${n}%`;
  let unit = l.unit === "times" && value === 1 ? "time" : value === 1 ? l.unit.replace(/([^s])s$/, "$1") : l.unit.replace(/\b(character|char|letter|digit|byte|second|minute|hour|day|week|month|year|item)$/i, "$1s");
  return `${l.sign}${/^[A-Z]/i.test(l.sign) ? " " : ""}${n}${unit ? ` ${unit}` : ""}`;
}

// src/rules.ts
var VERB = String.raw`(?:must|can|cannot|can't|may|will|should|is|are|isn't|aren't|has|have|includes?|contains?|shows?|displays?|sees?|receives?|gets?|sends?|does|do|doesn't|don't|starts?|ends?|expires?|remains?|stays?|becomes?|appears?|be|not|only|no|allows?|returns?|clears?|updates?|saves?|deletes?|removes?|creates?|redirects?|locks?|logs?|begins?|follows?|matches?|uses?|changes?|keeps?|opens?|closes?|goes|go|edit|taken|redirected|sent|asked|prompted)`, SPLIT = new RegExp(String.raw`\s*;\s+|,?\s+(?:and|but)\s+(?=(?:(?:I|we|he|she|they|it|the|a|an|my|their|its|no|all|any|every|each|further|other)\s+(?:[\w'-]+\s+){0,4}?)?${VERB}\b)|,\s+(?=(?:which|and then|then)\s+${VERB}\b)|,\s+(?=(?:must|contain|include|have|start|end|use|match|be|show|keep)s?\s)|,\s+(?=(?:no|at least|at most|up to|without|starting with)\s|[\w\s]{3,40}\bonly\b)`, "gi"), PLAIN = "must|can|cannot|may|will|should|is|are|has|have|expires?|shows?|sees?|gets?|receives?|returns?|applies|apply|sends?|displays?|contains?|includes?|starts?|ends?|opens?|closes?|redirects?|updates?|saves?|deletes?|creates?|locks?|allows?", SUBJECT = new RegExp(String.raw`^((?:(?!(?:${PLAIN})\b)[\w'’"-]+\s+){1,6})(${PLAIN})\b`, "i"), MODAL = /^(?:must|can|may|will|should)$/i, FINITE = /^(?:must|can|cannot|can't|may|will|should|is|are|isn't|aren't|has|have|expires|shows|sees|gets|receives|includes|contains|remains|stays|becomes|returns|sends|displays|starts|ends|updates|saves|locks|clears|logs|redirects|keeps|opens|closes|goes|appears|begins|follows|matches|uses|changes|creates|deletes|removes|allows|does|doesn't|do|don't)\b/i, BARE = /^(?:include|contain|be|not|have|start|end|match|receive|see|get|stay|remain|show|expire|allow|follow|use|keep|update|save|delete|remove|create|open|close|display|return|send|edit|go)\b/i, FRAGMENT = /^(?:no|at least|at most|up to|without|starting with|not (?:to|for|on|in|with|at))\s|\bonly$/i;
function clauses(text) {
  let quotes = [], hidden = text.replace(/`[^`]*`|["“][^"”]*["”]/g, (q) => `"${quotes.push(q) - 1}"`), restore = (p) => p.replace(/"(\d+)"/g, (_, n) => quotes[Number(n)]).replace(/[.;,]\s*$/, ""), out = [];
  for (let sentence of hidden.split(/(?<=[a-z\d)"”])\.\s+(?=[A-Z])/)) {
    let condition = sentence.match(/^((?:if|when|once|after|unless|while|before)\b[^,]*,)\s+/i), parts = sentence.slice(condition?.[0].length ?? 0).split(SPLIT).map((p) => p?.trim()).filter((p) => !!p), shared = parts[1]?.match(/^[a-z]+\s+((?:[\w-]+\s*){1,5})$/i)?.[1];
    shared && parts.length === 2 && /\b(?:can|cannot|must|may|will|should)\s+[a-z]+$/i.test(parts[0]) && BARE.test(parts[1]) && (parts[0] += ` ${shared}`);
    let [, subject, verb] = parts[0]?.match(SUBJECT) ?? [], full = (p) => !subject || !verb ? p : FINITE.test(p) && !BARE.test(p) ? subject + p : BARE.test(p) && !FRAGMENT.test(p) ? subject + (MODAL.test(verb) ? `${verb} ` : "") + p : FRAGMENT.test(p.replace(/[.;]$/, "")) && !SUBJECT.test(p) ? `${subject}${verb} ${p}` : p;
    out.push(...parts.map((p, i) => `${condition ? `${condition[1]} ` : ""}${i ? full(p) : p}`));
  }
  return out.map(restore);
}
var limitsIn = (text) => findLimits(text.slice(0, 3e3));
function rulesOf(c) {
  let make = (texts) => texts.map((text, i) => ({ id: `${c.id}.${i + 1}`, criterion: c.id, text, limits: limitsIn(text) }));
  if (!c.gwt) return make(clauses(c.text));
  let rules = make(c.gwt.then.flatMap(clauses)), setup = limitsIn([...c.gwt.given, ...c.gwt.when].join(". "));
  return rules[0] && (rules[0].limits = [...setup, ...rules[0].limits]), rules;
}
var allRules = (s) => s.criteria.flatMap(rulesOf), cap = (s) => s.charAt(0).toUpperCase() + s.slice(1), about = (r, l) => cap(l.text.length > 6 && l.text.length < r.text.length ? r.text.replace(/\s+/g, " ").slice(0, 90) : r.text.slice(0, 90));
function outcome(e, l) {
  return l.kind === "attempts" ? e.ok ? "Check against the story whether this attempt is still allowed" : "The limit has been reached and applies" : e.ok ? `Inside the limit "${l.text}": the rule allows it` : `Outside the limit "${l.text}": the rule does not allow it`;
}
function draftCases(story) {
  let out = [];
  for (let c of story.criteria) {
    let rules = rulesOf(c);
    c.gwt && out.push({ title: cap(`${c.gwt.when.join(" and ").replace(/^I\s+/i, "")}: ${c.gwt.then.join(" and ")}`).slice(0, 140), type: "positive", priority: "P1", preconditions: c.gwt.given.map(cap), steps: c.gwt.when.map((s) => cap(s.replace(/^I\s+/i, ""))), expected: cap(c.gwt.then.join(" and ")), covers: rules.map((r) => r.id) });
    for (let r of rules) for (let l of r.limits) for (let e of edges(l))
      out.push({ title: `${about(r, l)}: ${e.label}`, type: e.ok ? "boundary" : "negative", priority: e.ok ? "P2" : "P1", preconditions: [], steps: [`Try it with ${e.label}`], expected: outcome(e, l), covers: [r.id] });
  }
  return out.map((c, i) => ({ id: `TC${String(i + 1).padStart(2, "0")}`, ...c }));
}

// src/check.ts
var VAGUE_RESULT = /^(?:it |the (?:system|app|application|page|user|feature|result|output)s? )?(?:(?:should |must |will )?(?:works?|behaves?|functions?|is|are|be|happens?|succeeds?|passes)\s*)?(?:(?:as )?(?:expected|intended|designed|required|specified)|correct(?:ly)?|proper(?:ly)?|fine|ok(?:ay)?|success(?:ful(?:ly)?)?|appropriate(?:ly)?|valid|handled (?:correctly|gracefully|properly|appropriately))?[.!]?$/i, NUMBER = /(?<![\w.,/:#-])(?:₹|\$|€|£|Rs\.?\s?)?(\d[\d,]*(?:\.\d+)?)(?![\w/:]|[.,-]\d)/g, WORDS2 = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"], ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
function numbers(text) {
  let out = new Set([...text.matchAll(NUMBER)].map((m) => Number(m[1].replace(/,/g, ""))));
  for (let m of text.matchAll(/(?<![\w.,/:#])(\d[\d,]*(?:\.\d+)?)-?(?:[KMGT]i?B|ms|s|sec|min|h|hrs?|d|px|kg|km|cm|mm|chars?|characters?|digits?|%)\b/gi)) out.add(Number(m[1].replace(/,/g, "")));
  for (let m of text.matchAll(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi)) out.add(WORDS2.indexOf(m[1].toLowerCase()));
  for (let m of text.matchAll(/\b(\d+)(?:st|nd|rd|th)\b/gi)) out.add(Number(m[1]));
  return ORDINALS.forEach((w, i) => {
    new RegExp(`\\b${w}\\b`, "i").test(text) && out.add(i + 1);
  }), /\bonce\b/i.test(text) && out.add(1), /\b(twice|again|another)\b/i.test(text) && out.add(2), /\b(empty|blank)\b/i.test(text) && out.add(0), out;
}
var typed = (text) => new Set([...text.matchAll(/["“'`]([^"”'`]{1,400})["”'`]/g)].map((m) => [...m[1]].length)), wordsOf = (c) => [c.title, ...c.preconditions, ...c.steps, c.expected].join(`
`);
function missingEdges(l, cases) {
  let smooth = l.kind === "time" || /^[KMGT]i?B$/i.test(l.unit);
  return edges(l).filter((e) => {
    let bound = e.which === "below" || e.which === "min" ? l.min : l.max;
    return !cases.some((c) => {
      let text = wordsOf(c), n = numbers(text);
      if (!smooth) return n.has(e.value) || l.kind === "length" && typed(text).has(e.value);
      let inside = e.which === "min" || e.which === "max", near = [...n].some((x) => e.which === "below" || e.which === "max" ? x < bound && x >= bound * 0.5 : x > bound && x <= bound * 2), says = n.has(bound) && (e.which === "below" || e.which === "max" ? /\b(just under|just before|under|before|within|less than|below|still)\b/i : /\b(just over|just after|after|over|more than|above|past|later|expired|beyond)\b/i).test(text);
      return near || says || n.has(bound) && inside && /\bexactly\b/i.test(text);
    });
  }).map((e) => e.label);
}
function check(story, cases, waiting = {}) {
  let rules = allRules(story), byId = new Map(rules.map((r) => [r.id, r])), findings = [], add = (problem, level, where, message) => {
    findings.push({ problem, level, where, message });
  }, unclear = /* @__PURE__ */ new Map(), covering = new Map(rules.map((r) => [r.id, []]));
  for (let c of cases) {
    for (let ref of new Set(c.covers)) {
      if (byId.has(ref)) {
        covering.get(ref).push(c);
        continue;
      }
      let inside = rules.filter((r) => r.criterion === ref);
      inside.length === 1 ? covering.get(inside[0].id).push(c) : inside.length > 1 ? unclear.set(ref, [...unclear.get(ref) ?? [], c.id]) : add("unknown-rule", "gap", c.id, `Points to ${ref}, which is not in the story.`);
    }
    c.covers.length === 0 && add("unknown-rule", "gap", c.id, "Is not linked to any rule in the story."), c.steps.length === 0 && add("no-steps", "gap", c.id, "Has no steps."), VAGUE_RESULT.test(c.expected.trim()) && add("no-clear-result", "gap", c.id, c.expected.trim() ? `"${c.expected.trim()}" cannot fail. Say what the user sees.` : "Has no expected result.");
  }
  for (let [ref, ids] of unclear) {
    let inside = rules.filter((r) => r.criterion === ref);
    add("which-rule", "gap", ref, `Holds ${inside.length} rules, and ${ids.join(", ")} only ${ids.length === 1 ? "says" : "say"} "${ref}". Which of these are tested? ${inside.map((r) => `${r.id} ${r.text}`).join(" / ")}`);
  }
  let coverage = rules.map((rule) => {
    let own = covering.get(rule.id), missing = own.length ? rule.limits.flatMap((l) => missingEdges(l, own)) : [];
    return !own.length && waiting[rule.id] ? (add("waiting", "check", rule.id, `Waiting for an answer: ${waiting[rule.id]}`), { rule, cases: [], missing: [], waiting: waiting[rule.id] }) : (!own.length && unclear.has(rule.criterion) || (own.length ? missing.length && add("limit-not-tested", "gap", rule.id, `Not tested: ${missing.join(", ")}. The rule: ${rule.text}`) : add("rule-not-tested", "gap", rule.id, `No test for: ${rule.text}`)), { rule, cases: own.map((c) => c.id), missing });
  });
  cases.length && cases.every((c) => c.type === "positive") && add("only-happy-path", "check", "All tests", "Every test is a happy path. What happens when something goes wrong?");
  let known = numbers([story.title, story.want ?? "", story.benefit ?? "", ...story.criteria.map((c) => c.text)].join(`
`)), ends = rules.flatMap((r) => r.limits);
  for (let l of ends) for (let e of edges(l)) known.add(e.value);
  for (let c of cases) {
    let extra = [...numbers(c.expected.replace(/["“][^"”]*["”]/g, ""))].filter((n) => n > 2 && !known.has(n) && !numbers([...c.preconditions, ...c.steps].join(`
`)).has(n));
    extra.length && add("not-in-story", "check", c.id, `Expects ${extra.join(", ")}, a number the story does not mention. Ask, or take it out.`);
  }
  for (let id of Object.keys(waiting)) byId.has(id) || add("unknown-rule", "gap", id, "Is marked as waiting, but is not in the story.");
  let seen = /* @__PURE__ */ new Map();
  for (let c of cases) {
    let key = [...c.preconditions, ...c.steps, c.expected].map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()).join("|"), twin = seen.get(key);
    twin && c.steps.length ? add("duplicate", "check", c.id, `Same steps and result as ${twin}.`) : seen.set(key, c.id);
  }
  return findings.sort((a, b) => +(a.level === "check") - +(b.level === "check")), { coverage, findings, cases: cases.length };
}

// src/export.ts
var plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`, nameOf = (s) => `${s.key ? `${s.key} ` : ""}${s.title}`;
function planText(s, rules, qs, drafts) {
  let auto = new Set(drafts.flatMap((c) => c.covers)), out = [nameOf(s), `${plural(s.criteria.length, "criterion").replace("criterions", "criteria")}, ${plural(rules.length, "rule")}, ${plural(drafts.length, "test case")} from the text alone`, ""];
  return qs.length && out.push("Ask first", ...qs.map((q) => `  ? ${q.about}: ${q.text}`), ""), out.push("Rules", ...rules.map((r) => `  ${auto.has(r.id) ? "+" : "!"} ${r.id} ${r.text}`), "", "+ has a drafted test   ! needs one from you", ""), drafts.length && out.push("Drafted tests", ...drafts.map((c) => `  ${c.id} [${c.covers.join(", ")}] ${c.title}`), ""), out.join(`
`);
}
function checkText(s, k) {
  let done = k.coverage.filter((c) => c.cases.length && !c.missing.length).length, gaps = k.findings.filter((f) => f.level === "gap"), wait = k.findings.filter((f) => f.problem === "waiting"), look = k.findings.filter((f) => f.level === "check" && f.problem !== "waiting"), out = [nameOf(s), `${plural(k.cases, "test case")} fully cover ${done} of ${plural(k.coverage.length, "rule")}`, ""];
  return gaps.length && out.push("Gaps", ...gaps.map((f) => `  x ${f.where}: ${f.message}`), ""), wait.length && out.push("Not tested yet", ...wait.map((f) => `  \u2026 ${f.where}: ${f.message}`), ""), look.length && out.push("Worth a look", ...look.map((f) => `  ? ${f.where}: ${f.message}`), ""), k.findings.length || out.push("No gaps found.", ""), out.join(`
`);
}
var md = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([\\`*_[\]|~])/g, "\\$1").replace(/\s*\n\s*/g, "<br>");
function toMarkdown(s, k, cases, qs) {
  let state = (c) => c.waiting ? "\u23F3 waiting for an answer" : c.cases.length ? c.missing.length ? `\u26A0\uFE0F missing ${c.missing.join(", ")}` : "\u2705" : "\u274C no test", out = [`# Test design: ${md(nameOf(s))}`, "", `${plural(cases.length, "test case")} for ${plural(k.coverage.length, "rule")}.`, ""];
  qs.length && out.push("## Ask first", "", ...qs.map((q) => `- **${q.about}**: ${md(q.text)}`), ""), out.push("## What is covered", "", "| Rule | What it says | Tests | Covered |", "|---|---|---|---|", ...k.coverage.map((c) => `| ${c.rule.id} | ${md(c.rule.text)} | ${c.cases.join(", ") || "-"} | ${md(state(c))} |`), "");
  let other = k.findings.filter((f) => !["rule-not-tested", "limit-not-tested", "waiting"].includes(f.problem));
  other.length && out.push("## Worth a look", "", ...other.map((f) => `- **${md(f.where)}**: ${md(f.message)}`), ""), out.push("## Test cases", "");
  for (let c of cases)
    out.push(`### ${md(c.id)}: ${md(c.title)}`, "", `${md(c.type)}, ${md(c.priority)}, covers ${c.covers.join(", ") || "nothing"}`, ""), c.preconditions.length && out.push(`**Before you start:** ${c.preconditions.map(md).join("; ")}`, ""), out.push(...c.steps.map((x, i) => `${i + 1}. ${md(x)}`), "", `**Expected:** ${md(c.expected)}`, "");
  return out.join(`
`);
}
var line = (x) => x.replace(/\s*\n\s*/g, " ").trim(), lower = (x) => line(x).replace(/^(?!I\b)[A-Z](?=[a-z]|n?\s)/, (c) => c.toLowerCase());
function toGherkin(s, cases, waiting = {}) {
  let out = [...Object.entries(waiting).map(([id, q]) => `# Waiting ${id}: ${line(q)}`), ...s.key ? [`@${s.key}`] : [], `Feature: ${line(s.title)}`, ...s.role ? [`  As a ${line(s.role)}`] : [], ...s.want ? [`  I want to ${line(s.want)}`] : [], ...s.benefit ? [`  So that ${line(s.benefit)}`] : []], steps = (word, items) => items.map((x, i) => `    ${i ? "And" : word} ${lower(x)}`);
  for (let c of cases) out.push("", `  ${[...c.covers, c.type, c.priority, c.id].filter(Boolean).map((t) => `@${t.replace(/\s+/g, "-")}`).join(" ")}`, `  Scenario: ${line(c.title)}`, ...steps("Given", c.preconditions), ...steps("When", c.steps), ...steps("Then", c.expected.split(`
`).filter((x) => x.trim())));
  return `${out.join(`
`)}
`;
}
var cell = (x) => `"${(/^[=@\t]|^[+-](?![\d\s])/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"`, csv = (rows) => `${rows.map((r) => r.map(cell).join(",")).join(`
`)}
`, LEVEL = { P1: "High", P2: "Medium", P3: "Low" }, toTestRail = (s, cases) => csv([
  ["Title", "Section", "Type", "Priority", "Preconditions", "Steps", "Expected Result", "References"],
  ...cases.map((c) => [c.title, nameOf(s), c.type === "security" ? "Security" : c.type === "non-functional" ? "Performance" : "Functional", LEVEL[c.priority] ?? c.priority, c.preconditions.join(`
`), c.steps.map((x, i) => `${i + 1}. ${x}`).join(`
`), c.expected, [s.key, ...c.covers].filter(Boolean).join(", ")])
]), toXray = (s, cases) => csv([
  ["Test ID", "Summary", "Priority", "Labels", "Requirement", "Precondition", "Action", "Expected Result"],
  ...cases.flatMap((c) => (c.steps.length ? c.steps : [""]).map((x, i, all) => [c.id, i ? "" : c.title, i ? "" : c.priority, i ? "" : [c.type, ...c.covers].join(" "), i ? "" : s.key ?? "", i ? "" : c.preconditions.join("; "), x, i === all.length - 1 ? c.expected : ""]))
]);

// src/parse.ts
var HEADING = /^#{1,6}\s+(.+)$/, AC_HEADING = /^(?:the\s+)?(?:acceptance\s+(?:criteria|criterion|tests?|conditions?)|ACs?|conditions of satisfaction|scenarios?)\b[^a-z]*(?:\([^)]*\))?\s*:?$/i, STEP = /^(given|when|then|and|but)\b[\s:,]*(.*)$/i;
function plain(text) {
  let jira = /^h[1-6]\.\s/m.test(text);
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, `
`).replace(/<!--[\s\S]*?-->/g, "").replace(/<br\s*\/?>/gi, `
`).replace(/<\/?(?:p|div|b|strong|i|em|u|span|ul|ol)\b[^>]*>/gi, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").split(`
`).map((raw) => {
    let l = raw.replace(/\s+/g, " ").trim().replace(/ ?\\$/, "");
    jira && (l = l.replace(/^#+\s+/, "- ").replace(/^h([1-6])\.\s*/, (_, n) => `${"#".repeat(Number(n))} `));
    let bold = l.match(/^(?:\*\*|__)([^*_]+)(?:\*\*|__):?$/) ?? (jira ? l.match(/^\*([^*]+)\*:?$/) : null);
    return bold && !STEP.test(bold[1]) ? `## ${bold[1].replace(/:$/, "")}` : l.replace(/\*\*|__/g, "").replace(/(^|\s)\*(given|when|then|and|but)\*(?=\s)/gi, "$1$2").replace(/^((?:[-*•+]|\d+[.)])\s+)\[[ xX]\]\s*/, "$1").replace(/^(-{3,}|\*{3,}|_{3,}|(?:```|~~~).*)$/, "");
  });
}
var heading = (l) => l.match(HEADING)?.[1]?.replace(/:$/, "").trim();
function gwtOf(steps) {
  let g = { given: [], when: [], then: [] }, at;
  for (let [word, text] of steps) {
    let w = word.toLowerCase();
    (w === "given" || w === "when" || w === "then") && (at = w), at && text && g[at].push(text.replace(/[,.;]\s*$/, "").trim());
  }
  return g.when.length && g.then.length ? g : void 0;
}
function inline(text) {
  let m = text.match(/^(?:given\s+(.+?)[,;.]?\s+)?when\s+(.+?)[,;.]?\s+then\s+(.+)$/i);
  if (!m) return;
  let more = (first, body) => body.split(/[,;]\s+and\s+(?=I\s|the\s)/i).map((s, i) => [i ? "and" : first, s]);
  return [...m[1] ? more("given", m[1]) : [], ...more("when", m[2]), ...more("then", m[3])];
}
function criteria(lines) {
  let found = [], cur, blank = !1, open = (label) => {
    found.push(cur = { ...label && { label }, text: [], steps: [] });
  };
  for (let raw of lines) {
    if (!raw) {
      blank = !0;
      continue;
    }
    if (/^\|?[\s:|-]+\|?$/.test(raw)) continue;
    let l = raw, fresh = !1;
    if (l.startsWith("|")) {
      let cells = l.split("|").map((c) => c.trim()).filter(Boolean), body = cells.reduce((a, b) => b.length > a.length ? b : a, "");
      if (/^(criteri(?:a|on)|description|acceptance criteri(?:a|on)|text)$/i.test(body)) continue;
      let id = cells.find((c) => /^AC[- ]?\d+$/i.test(c));
      l = id ? `${id}: ${body}` : body, fresh = !0;
    }
    let bullet = l.match(/^(?:[-*•+]|\d+[.)]|\(\d+\))\s+(.+)$/);
    bullet && (l = bullet[1], fresh = !0);
    let head = heading(l);
    if (head) {
      if (/^(gherkin|scenarios?$|happy path|positive|negative|edge|error)/i.test(head)) {
        blank = !0;
        continue;
      }
      l = head;
    }
    let label = l.match(/^(AC[- ]?\d+(?:\.\d+)?)\s*[:.)–-]\s*(.*)$/i) ?? l.match(/^(AC[- ]?\d+)$/i);
    if (label && (open(label[1].toUpperCase().replace(/[- ]/, "")), l = label[2] ?? "", fresh = !1, blank = !1, !l))
      continue;
    let scenario = l.match(/^scenario(?:[_ ]?(?:outline|name|\d+))*\s*[:–-]\s*(.*)$/i);
    if (scenario) {
      (!cur || cur.steps.length || cur.text.length) && open(), cur.text.push(scenario[1]), blank = !1;
      continue;
    }
    let step = l.match(STEP), line2 = inline(l);
    if (line2)
      (!cur || cur.steps.length || cur.text.length && fresh) && open(), cur.steps.push(...line2);
    else if (step && (cur?.steps.length || /^given$/i.test(step[1]) || /^when$/i.test(step[1]) && !/[,;]\s/.test(step[2]))) {
      let first = /^given$/i.test(step[1]) || /^when$/i.test(step[1]) && cur?.steps.some(([w]) => /^then$/i.test(w));
      (!cur || first && cur.steps.length || fresh && cur.text.length && !cur.steps.length) && open(), cur.steps.push([step[1], step[2].replace(/^(given|when|then)\s+/i, "")]);
    } else if (fresh || !cur || blank && !cur.steps.length)
      open(), cur.text.push(l);
    else if (cur.steps.length) {
      if (blank) continue;
      cur.steps.at(-1)[1] += ` ${l}`;
    } else cur.text.push(l);
    blank = !1;
  }
  let used = new Set(found.map((f) => f.label)), n = 0, next = () => {
    do
      n++;
    while (used.has(`AC${n}`));
    return `AC${n}`;
  };
  return found.filter((f) => f.text.length || f.steps.length).map((f) => {
    let gwt = gwtOf(f.steps), steps = f.steps.map(([w, t]) => `${w.toLowerCase()} ${t}`).join(" ");
    return { id: f.label ?? next(), text: [f.text.join(" "), steps && steps[0].toUpperCase() + steps.slice(1)].filter(Boolean).join(f.steps.length ? ": " : " ").replace(/\s+/g, " ").trim(), ...gwt && { gwt } };
  });
}
var ROLE = /^as an?\s+(.+?)(?:,?\s+(?=I\s+(?:want|need|can|would|should|must)\b)|[,.]?$)/i;
function parseStories(text) {
  let lines = plain(text), roles = lines.flatMap((l, i) => ROLE.test(l.replace(/^[-*•+]\s+/, "")) ? [i] : []), starts = roles.length > 1 ? roles.map((r, i) => {
    let s = r;
    for (; s > 0 && s - 1 > (roles[i - 1] ?? -1) && (lines[s - 1] === "" || heading(lines[s - 1]) && !AC_HEADING.test(heading(lines[s - 1]))); ) s--;
    return i === 0 ? 0 : s;
  }) : [0];
  return starts.map((s, i) => parseOne(lines.slice(s, starts[i + 1])));
}
function parseOne(lines) {
  let r = lines.findIndex((l) => ROLE.test(l.replace(/^[-*•+]\s+/, ""))), heads = lines.slice(0, r < 0 ? void 0 : r).flatMap((l) => heading(l) ?? []).filter((h) => !AC_HEADING.test(h) && !/^(?:user )?stor(?:y|ies)$|^(?:description|narrative|summary)$/i.test(h)), name = heads.find((h) => /[A-Z][A-Z0-9]+-\d+/.test(h)) ?? heads.at(r < 0 ? 0 : -1) ?? lines.find((l) => l && !ROLE.test(l)) ?? "Untitled story", key = name.match(/^\[?([A-Z][A-Z0-9]+-\d+)\]?\s*[:–-]?\s*(.*)$/), story = {}, after = r + 1;
  if (r >= 0) {
    let part = [], i = r;
    for (; i < lines.length && lines[i] !== void 0; i++) {
      let l = lines[i].replace(/^[-*•+]\s+/, "");
      if (i > r && (heading(l) || AC_HEADING.test(l) || /^(given|scenario|AC[- ]?\d)/i.test(l)) || !l && /so that|in order to/i.test(part.join(" ")) || !l && !/^(i\s|so that|in order)/i.test((lines[i + 1] ?? "").replace(/^[-*•+]\s+/, ""))) break;
      part.push(l);
    }
    after = i;
    let m = part.join(" ").replace(/\s+/g, " ").match(/^as an?\s+(.+?),?\s+(?:I\s+(?:want|need|would like|wish)(?:\s+to)?|I\s+(?:can|should be able to|must be able to))\s+(.+?)(?:[,.]?\s+(?:so that|so|in order to|because)\s+(.+?))?[.]?$/i), role = part.join(" ").match(ROLE)?.[1];
    story = { ...(m?.[1] ?? role) && { role: m?.[1] ?? role }, ...m?.[2] && { want: m[2] }, ...m?.[3] && { benefit: m[3] } };
  }
  let start = lines.findIndex((l) => AC_HEADING.test(heading(l) ?? l)), region = lines.slice(start >= 0 ? start + 1 : after), end = region.findIndex((l) => {
    let h = heading(l) ?? (/^[A-Z][\w ]{2,30}:$/.test(l) ? l : void 0);
    return h !== void 0 && !/^(scenario|gherkin|AC[- ]?\d|happy path|positive|negative|edge|error)/i.test(h);
  });
  end >= 0 && (region = region.slice(0, end)), start < 0 && (region = region.filter((l) => /^(?:[-*•+]|\d+[.)]|\|)\s*\S|^(?:scenario|given|when|then|and|but|AC[- ]?\d)\b/i.test(l) || l === ""));
  let found = criteria(region);
  return found.some((c) => c.text) || (found = criteria(lines.slice(after).filter((l) => /^(?:scenario\b.*[:–-]|(?:given|when|then|and|but)\b)/i.test(l))).filter((c) => c.gwt)), { ...key && { key: key[1] }, title: (key?.[2] || name).replace(/^(?:user )?story\s*\d*\s*[:–-]\s*/i, ""), ...story, criteria: found };
}

// src/questions.ts
var VAGUE = [
  [/\b(quickly|fast|promptly|instantly|immediately|in a timely manner|real[- ]time)\b/i, 'How fast is "%s"? Give a number, such as "within 2 seconds".'],
  [/\b(user[- ]friendly|intuitive|easy to use|easily|seamless(?:ly)?|clean|nice|modern)\b/i, 'What would show that it is "%s"? Name something you can see.'],
  [/\b(appropriate(?:ly)?|properly|correctly|as expected|as needed|as required|suitable|relevant|reasonable|valid data)\b/i, '"%s" hides the rule. What exactly should happen?'],
  [/\b(etc\b\.?|and so on|and more|and similar|such as)/i, 'The list is open ("%s"). Which items are in scope?'],
  [/\b(some|several|many|few|various|multiple|a lot of|large|small|long|short) (?!of the\b)(?=[a-z]+s\b)/i, 'How many or how big is "%s"?'],
  [/\b(robust|secure(?:ly)?|scalable|reliabl[ey]|performant|efficient(?:ly)?)\b/i, '"%s" cannot be tested as it stands. What test would prove it?'],
  [/\b(TBD|TBC|to be (?:decided|defined|confirmed))\b/i, 'This is still open ("%s").']
];
function questions(s) {
  let out = [], ask = (about2, text) => {
    out.some((q) => q.about === about2 && q.text === text) || out.push({ about: about2, text });
  };
  !s.role || !s.want ? ask("Story", 'Who is this for, and what do they want? There is no "As a ..., I want ...".') : s.benefit || ask("Story", 'Why do they want it? Without a "so that", it is hard to say which failures matter most.'), s.criteria.length === 0 && ask("Story", "What are the acceptance criteria? None were found, so there is nothing to test against.");
  for (let c of s.criteria) {
    let t = c.text.replace(/["“][^"”]*["”]/g, '""');
    for (let [re2, q] of VAGUE) {
      let m = t.match(re2);
      m && ask(c.id, q.replace("%s", m[1].trim()));
    }
    for (let l of rulesOf(c).flatMap((r) => r.limits))
      /^between\b/i.test(l.text) && !/\binclusive|both included\b/i.test(t) && ask(c.id, `"${l.text}": are both ends included?`), l.kind === "attempts" && ask(c.id, `"${l.text}": is attempt ${l.max} still processed, or is it the one that triggers the rule?`);
    /\bnotif(?:y|ied|ication)/i.test(t) && !/\b(email|e-mail|sms|text message|push|in-app|banner|toast|message|whatsapp)\b/i.test(t) && ask(c.id, "Notified how, and with what words?"), /\b(locked|blocked|suspended|disabled)\b/i.test(t) && !/\b(for|until|after)\b[^.]*\b(\d+|admin|support|reset|unlock)/i.test(t) && ask(c.id, "For how long, and how does it end?"), /\b(error|error message|validation message|warning)\b/i.test(t) && !/["“]/.test(c.text) && ask(c.id, "What does the message say?");
  }
  let unhappy = /\b(invalid|error|fail|expired?|not|cannot|can't|blocked|locked|reject|only|wrong|incorrect|empty|missing|denied|unable)\b/i;
  return s.criteria.length && !s.criteria.some((c) => unhappy.test(c.text) || rulesOf(c).some((r) => r.limits.length)) && ask("Story", "Every criterion is a happy path. What should happen when the input is wrong or a step fails?"), out;
}

// src/cli.ts
var HELP = `story-tests: find every rule in a user story, and check that your test cases cover them

Usage
  story-tests plan <story.md>                    Questions to ask, the rules, and drafted boundary tests
  story-tests check <story.md> <cases>           What these test cases miss, or made up
  story-tests export <story.md> <cases> --out d  Write Markdown, Gherkin, TestRail and Xray files

<cases> is .json, .feature, or a .csv from TestRail or Xray. Use - to read the story from standard input.

Options
  --story <key or n>  Which story, when the file holds more than one
  --format <name>     text (default) or json, for plan and check
  --strict            check: exit with 1 when there are gaps
  --out <dir>         export: where to write (default: test-design)
  -h, --help          Show this help

Exit codes: 0 fine, 1 --strict found gaps, 2 something went wrong
`;
function pick(stories, which) {
  if (which === void 0) {
    if (stories.length > 1) throw new Error(`This file holds ${stories.length} stories. Choose one with --story:
${stories.map((s2, i) => `  ${s2.key ?? i + 1}  ${s2.title}`).join(`
`)}`);
    return stories[0];
  }
  let s = stories.find((x) => x.key?.toLowerCase() === which.toLowerCase()) ?? stories[Number(which) - 1];
  if (!s) throw new Error(`No story "${which}" in this file.`);
  return s;
}
function main() {
  let { values: o, positionals } = parseArgs({
    allowPositionals: !0,
    options: { story: { type: "string" }, format: { type: "string", default: "text" }, strict: { type: "boolean" }, out: { type: "string", default: "test-design" }, help: { type: "boolean", short: "h" } }
  }), [command, file, casesFile] = positionals;
  if (o.help || !command)
    return process.stdout.write(HELP), o.help ? 0 : 2;
  if (!["plan", "check", "export"].includes(command)) throw new Error(`Unknown command "${command}". Use plan, check or export.`);
  if (!["text", "json"].includes(o.format)) throw new Error("--format must be text or json");
  if (!file) throw new Error("Which story? Give a file.");
  let read = (p) => {
    try {
      return readFileSync(p === "-" ? 0 : p, "utf8");
    } catch {
      throw new Error(`Could not read ${p}`);
    }
  }, story = pick(parseStories(read(file)), o.story), rules = allRules(story), qs = questions(story), print = (json, text2) => {
    process.stdout.write(o.format === "json" ? `${JSON.stringify(json, null, 2)}
` : text2);
  };
  if (command === "plan") {
    let drafts = draftCases(story);
    return print({ story, questions: qs, rules: rules.map((r) => ({ id: r.id, text: r.text, limits: r.limits.map((l) => l.text), drafted: drafts.some((c) => c.covers.includes(r.id)) })), cases: drafts }, planText(story, rules, qs, drafts)), 0;
  }
  if (!casesFile) throw new Error("Which test cases? Give a .json, .feature or .csv file.");
  let text = read(casesFile), given;
  try {
    given = readCases(casesFile, text);
  } catch (e) {
    throw new Error(`${casesFile}: ${e.message}`);
  }
  let { cases } = given, result = check(story, cases, given.waiting);
  if (command === "check")
    return print({ rules: result.coverage.map((c) => ({ id: c.rule.id, text: c.rule.text, cases: c.cases, missing: c.missing, ...c.waiting && { waiting: c.waiting } })), findings: result.findings }, checkText(story, result)), o.strict && result.findings.some((f) => f.level === "gap") ? 1 : 0;
  mkdirSync(o.out, { recursive: !0 });
  let name = (story.key ?? (file === "-" ? "story" : basename(file).replace(/\.\w+$/, ""))).toLowerCase().replace(/[^\w-]+/g, "-"), files = { md: toMarkdown(story, result, cases, qs), feature: toGherkin(story, cases, given.waiting), "testrail.csv": toTestRail(story, cases), "xray.csv": toXray(story, cases) };
  for (let [ext, body] of Object.entries(files)) {
    let p = join(o.out, `${name}.${ext}`);
    writeFileSync(p, body), process.stdout.write(`Wrote ${p}
`);
  }
  return 0;
}
try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`story-tests: ${e.message}
`), process.exitCode = 2;
}
