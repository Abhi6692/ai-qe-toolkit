#!/usr/bin/env node

// src/cli.ts
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";

// src/locator.ts
function parts(selector) {
  let out = [], current = "", quote = "";
  for (let i2 = 0; i2 < selector.length; i2++) {
    let c = selector[i2];
    if (quote) {
      if (c === "\\") {
        current += c + (selector[++i2] ?? "");
        continue;
      }
      c === quote && (quote = "");
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">" && selector[i2 + 1] === ">") {
      out.push(current.trim()), current = "", i2++;
      continue;
    }
    current += c;
  }
  return out.push(current.trim()), out.filter(Boolean);
}
var ROLE_NAMES = {
  textbox: "field",
  searchbox: "search field",
  combobox: "dropdown",
  listbox: "list",
  img: "image",
  spinbutton: "number field",
  status: "status message",
  alert: "alert message",
  listitem: "list item",
  menuitem: "menu item",
  cell: "table cell"
};
function quoted(s) {
  let m = s.match(/^"((?:[^"\\]|\\.)*)"/);
  return m ? m[1].replace(/\\(.)/g, "$1") : s.replace(/[is]$/, "");
}
function describePart(p) {
  let m;
  if (m = p.match(/^internal:role=([\w-]+)(.*)$/)) {
    let role = ROLE_NAMES[m[1]] ?? m[1], name = m[2].match(/\[name=("(?:[^"\\]|\\.)*"|\/.*\/)[a-z]*\]/);
    return name ? `the "${quoted(name[1])}" ${role}` : `the ${role}`;
  }
  if (m = p.match(/^internal:label=(.*)$/)) return `the "${quoted(m[1])}" field`;
  if (m = p.match(/^(?:internal:)?text=(.*)$/)) return `"${quoted(m[1])}"`;
  if (m = p.match(/^internal:testid=\[[\w-]+=("(?:[^"\\]|\\.)*").*\]$/)) return `the "${quoted(m[1])}" element`;
  if (m = p.match(/^internal:attr=\[(\w+)=("(?:[^"\\]|\\.)*").*\]$/)) {
    let kind = { placeholder: "field", alt: "image" }[m[1]] ?? "element";
    return `the "${quoted(m[2])}" ${kind}`;
  }
  return `\`${p}\``;
}
function describeLocator(selector) {
  let words = "", all = parts(selector);
  for (let [i2, p] of all.entries()) {
    let m;
    if (m = p.match(/^nth=(-?\d+)$/)) {
      let n = Number(m[1]);
      words += n === -1 ? " (the last one)" : ` (number ${n + 1})`;
    } else if (m = p.match(/^internal:has-text=(.*)$/)) words += ` that contains "${quoted(m[1])}"`;
    else if (p === "internal:control=enter-frame") words = words.replace(/^.*$/, `the embedded page (\`${all[i2 - 1]}\`)`);
    else {
      if (/^(internal:(has|has-not|and|or|describe|has-not-text)=|visible=)/.test(p)) continue;
      words = words ? `${describePart(p)} in ${words}` : describePart(p);
    }
  }
  return words || `\`${selector}\``;
}

// src/secrets.ts
var HIDDEN = "[hidden]", NAME = /pass(word|wd|phrase|code)|\bpwd\b|secret|token|api[-_ ]?key|authori[sz]ation|cookie|credential|session[-_ ]?id|private[-_ ]?key|\b(otp|cvv|cvc|pin|ssn|aadhaa?r|pan|iban)\b|(card|account)[-_ ]?(number|no)\b|security code|one[- ]time/i, isSecretName = (name) => NAME.test(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ")) || NAME.test(name), Redactor = class {
  values = /* @__PURE__ */ new Set();
  /** Remembers a value typed into a secret field, so it is hidden wherever it turns up. */
  learn(value) {
    typeof value == "string" && value.length >= 3 && this.values.add(value);
  }
  learnFromBody(text) {
    try {
      this.visit(JSON.parse(text));
    } catch {
    }
  }
  visit(node) {
    if (Array.isArray(node)) node.forEach((x2) => this.visit(x2));
    else if (node && typeof node == "object")
      for (let [k, v] of Object.entries(node))
        isSecretName(k) && this.learn(v), this.visit(v);
  }
  text(input) {
    let s = input;
    for (let v of [...this.values].sort((a, b) => b.length - a.length))
      for (let form of /* @__PURE__ */ new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)])) s = s.split(form).join(HIDDEN);
    return s.replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, HIDDEN).replace(/\b(Bearer|Basic)\s+(?!\[hidden\])[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`).replace(/\b(sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr]|AKIA|AIza)[-_]?[\w-]{12,}/g, HIDDEN).replace(/\b(?:\d[ -]?){13,19}\b/g, (n) => isCardNumber(n) ? HIDDEN : n).replace(/([?&#;])([^=&#;\s]+)=([^&#;\s"'`]+)/g, (all, sep, key, _v) => isSecretName(safeDecode(key)) ? `${sep}${key}=${HIDDEN}` : all).replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g, `$1${HIDDEN}@`);
  }
  /** Redacts a request or response body: JSON and form fields by key, then the text rules. */
  body(input) {
    try {
      let clean = (node) => Array.isArray(node) ? node.map(clean) : node && typeof node == "object" ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, isSecretName(k) && v !== null && typeof v != "object" ? HIDDEN : clean(v)])) : node;
      return this.text(JSON.stringify(clean(JSON.parse(input))));
    } catch {
      return this.text(input.replace(/(^|&)([^=&\s]+)=([^&\s]*)/g, (all, sep, key) => isSecretName(safeDecode(key)) ? `${sep}${key}=${HIDDEN}` : all));
    }
  }
}, safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
function isCardNumber(text) {
  let d = text.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return !1;
  let sum = 0;
  for (let i2 = 0; i2 < d.length; i2++) {
    let n = Number(d[d.length - 1 - i2]);
    i2 % 2 && (n = n * 2 > 9 ? n * 2 - 9 : n * 2), sum += n;
  }
  return sum % 10 === 0;
}

// src/report.ts
var short = (s, max2) => {
  let one = s.replace(/\s+/g, " ").trim();
  return one.length > max2 ? `${one.slice(0, max2 - 1)}\u2026` : one;
}, times = (n) => n === "1" ? "once" : `${n} times`, upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function buildReport(trace) {
  let redact = new Redactor();
  for (let a of trace.actions)
    ["fill", "type", "pressSequentially"].includes(a.method) && isSecretName(describeLocator(a.params.selector ?? "")) && redact.learn(a.params.value ?? a.params.text);
  for (let n of trace.network)
    redact.learnFromBody(n.requestBody), redact.learnFromBody(n.responseBody);
  let end = trace.failure?.time ?? 1 / 0, done = trace.actions.filter((a) => a.time <= end + 50 && toStep(a, trace.baseURL)), failedAction = failedMethod(trace.failure?.message) === done.at(-1)?.method ? done.at(-1) : void 0, steps = dedupe(done.map((a) => redact.text(toStep(a, trace.baseURL)))), lastAction = done.at(-1), lastStart = lastAction?.time ?? 0, cause = failedAction ? done.at(-2) : lastAction, trigger = cause ? after(cause, trace.baseURL) : "", isNoise = (n) => /\/favicon\.ico(\?|$)/.test(n.url), failed = trace.network.filter((n) => !isNoise(n) && (n.status >= 400 || n.failure)), inLastStep = (time) => time >= lastStart, apiInLastStep = trace.network.filter((n) => n.isApi && inLastStep(n.time) && !failed.includes(n)), calls = [...failed.sort((a, b) => Number(inLastStep(b.time)) - Number(inLastStep(a.time))), ...apiInLastStep].slice(0, 5), errors = trace.errors.filter((e) => !/^Failed to load resource/.test(e.message)), lateError = errors.find((e) => inLastStep(e.time)), lateFailure = failed.find((n) => inLastStep(n.time)), { expected, actual, symptom } = explain(trace, failedAction), actualParts = [actual];
  lateFailure && actualParts.push(`${lateFailure.method} ${path(lateFailure.url)} ${lateFailure.failure ? `failed: ${lateFailure.failure}` : `returned ${lateFailure.status}`}.`), lateError && actualParts.push(`The browser console shows "${short(lateError.message, 160)}".`);
  let title = symptom;
  lateFailure && !lateFailure.failure && lateFailure.status >= 500 ? title = `${lateFailure.method} ${pathOnly(lateFailure.url)} returns ${lateFailure.status}` : lateError && (title = `"${short(lateError.message, 80)}"`);
  let env = [
    ["Browser", trace.browser],
    ["Screen", trace.viewport],
    ["URL", trace.baseURL || origin(trace)],
    ["Run on", [platformName(trace.platform), trace.startedAt?.toISOString().replace(/T(\d\d:\d\d).*/, " $1 UTC")].filter(Boolean).join(", ")],
    ["Test", trace.failure?.location ?? ""],
    ["Playwright", trace.playwright]
  ];
  return {
    title: redact.text(upper([title || "Unexpected behaviour", trigger].filter(Boolean).join(" "))),
    test: redact.text(trace.title.replace(/^\S+:\d+ › /, "")),
    steps,
    expected: redact.text(expected),
    actual: redact.text(actualParts.filter(Boolean).join(" ")),
    caution: caution(trace),
    requests: calls.map((n) => ({
      summary: redact.text(`${n.method} ${path(n.url)} \u2192 ${n.failure ?? (n.status === -1 ? "no response" : n.status)}`),
      request: n.requestBody ? short(redact.body(n.requestBody), 600) : void 0,
      response: n.responseBody ? short(redact.body(n.responseBody), 600) : void 0,
      curl: failed.includes(n) ? curl(n, redact) : void 0
    })),
    errors: [...new Set(errors.map((e) => redact.text(short(e.message, 300) + (e.where ? ` (${e.where})` : ""))))].slice(0, 5),
    environment: env.filter(([, v]) => v).map(([k, v]) => [k, redact.text(v)]),
    moreFailures: trace.moreFailures,
    hasScreenshot: !!trace.screenshot,
    showFailure: !!trace.failure && !expected,
    failure: redact.text(trace.failure ? trace.failure.message.split(/\nCall log:/)[0].trim() : "").slice(0, 1200)
  };
}
function toStep(a, baseURL) {
  let p = a.params, target = p.selector ? describeLocator(p.selector) : "", value = (v) => isSecretName(target) ? "[hidden]" : `"${short(String(v ?? ""), 120)}"`;
  switch (a.method) {
    case "goto":
      return `Open ${resolveUrl(String(p.url), baseURL)}`;
    case "reload":
      return "Reload the page";
    case "goBack":
      return "Go back in the browser";
    case "goForward":
      return "Go forward in the browser";
    case "click":
    case "tap":
      return `${p.button === "right" ? "Right-click" : p.clickCount === 2 ? "Double-click" : a.method === "tap" ? "Tap" : "Click"} ${target}`;
    case "dblclick":
      return `Double-click ${target}`;
    case "hover":
      return `Hover over ${target}`;
    case "fill":
    case "type":
      return (p.value ?? p.text) === "" ? `Clear ${target}` : `Enter ${value(p.value ?? p.text)} in ${target}`;
    case "press":
      return `Press ${p.key} in ${target}`;
    case "keyboardPress":
      return `Press ${p.key}`;
    case "keyboardType":
    case "keyboardInsertText":
      return `Type "${short(String(p.text ?? ""), 120)}"`;
    case "check":
      return `Tick ${target}`;
    case "uncheck":
      return `Untick ${target}`;
    case "selectOption": {
      let chosen = (p.options ?? []).map((o) => o.label ?? o.valueOrLabel ?? o.value ?? (o.index !== void 0 ? `option ${o.index + 1}` : "")).filter(Boolean).join(", ");
      return `Choose ${chosen ? value(chosen) : "an option"} in ${target}`;
    }
    case "setInputFiles": {
      let files = [...p.localPaths ?? [], ...(p.payloads ?? []).map((f) => f.name)].map((f) => String(f).split(/[\\/]/).pop());
      return `Upload ${files.length ? files.map((f) => `"${f}"`).join(", ") : "a file"} to ${target}`;
    }
    case "dragAndDrop":
      return `Drag ${describeLocator(p.source ?? "")} to ${describeLocator(p.target ?? "")}`;
    case "fetch":
      return p.url ? `Send ${p.method ?? "GET"} ${resolveUrl(String(p.url), baseURL)}` : void 0;
    default:
      return;
  }
}
function after(a, baseURL) {
  let step = toStep(a, baseURL);
  if (a.method === "goto") return `on ${pathOnly(resolveUrl(String(a.params.url), baseURL))}`;
  let verb = { Click: "clicking", Enter: "entering", Clear: "clearing", Press: "pressing", Tick: "ticking", Untick: "unticking", Choose: "choosing", Upload: "uploading", Hover: "hovering", Drag: "dragging", Send: "sending", Reload: "reloading", Type: "typing", Tap: "tapping", Go: "going" }[step.split(" ")[0]];
  return verb ? `after ${verb} ${step.slice(step.indexOf(" ") + 1)}` : "";
}
function failedMethod(message = "") {
  let name = message.match(/^(?:\w*Error: )?(?:locator|page|frame|elementHandle|keyboard|apiRequestContext)\.(\w+): /)?.[1];
  if (name)
    return ["get", "post", "put", "patch", "delete", "head"].includes(name) ? "fetch" : { pressSequentially: "type", dragTo: "dragAndDrop", waitFor: "waitForSelector", setChecked: "check" }[name] ?? name;
}
function explain(trace, failedAction) {
  if (!trace.failure) return { expected: "", actual: "", symptom: "" };
  let message = trace.failure.message, field = (name) => message.match(new RegExp(`^\\s*${name}[^:\\n]*:[ \\t]*(.+)$`, "mi"))?.[1]?.trim();
  if (failedAction) {
    let step = toStep(failedAction, trace.baseURL), target2 = failedAction.params.selector ? describeLocator(failedAction.params.selector) : "the page", seconds = message.match(/Timeout (\d+)ms/)?.[1], reason = /intercepts pointer events/.test(message) ? "Something else covers it." : /not visible/.test(message) ? "It is on the page but not visible." : /not enabled|disabled/.test(message) ? "It stays disabled." : /strict mode violation/.test(message) ? "More than one element matches." : /waiting for/.test(message) ? "It never appears." : "";
    return {
      expected: `This step works: ${step}`,
      actual: `The step could not be completed${seconds ? ` within ${Number(seconds) / 1e3} seconds` : ""}. ${reason || short(message.split(`
`)[0], 200)}`,
      symptom: failedAction.method === "goto" ? `${pathOnly(resolveUrl(String(failedAction.params.url), trace.baseURL))} does not open` : failedAction.method === "fetch" ? `${step.slice(5)} fails` : `Cannot use ${target2}`
    };
  }
  if (failedMethod(message) === "waitForSelector") {
    let wait = trace.actions.filter((a) => a.method === "waitForSelector" && a.time <= trace.failure.time + 100).at(-1);
    if (wait) {
      let target2 = upper(describeLocator(wait.params.selector ?? "")), gone = ["hidden", "detached"].includes(wait.params.state);
      return { expected: `${target2} ${gone ? "disappears" : "appears"}.`, actual: `${target2} ${gone ? "stays on the page" : "never appears"}.`, symptom: `${target2} ${gone ? "does not disappear" : "does not appear"}` };
    }
  }
  if (/Test timeout of \d+ms exceeded/.test(message))
    return { expected: "The test finishes in time.", actual: short(message.split(`
`)[0], 200), symptom: "Test ran out of time" };
  let matcher = message.match(/\)?\.(?:not\.)?(to[A-Z]\w+)/)?.[1] ?? "", not = /\.not\.to[A-Z]/.test(message.split(`
`)[0]), check = trace.actions.filter((a) => a.method === "expect" && a.time <= trace.failure.time + 100).at(-1), target = check?.params.selector && field("Locator") ? describeLocator(check.params.selector) : "", want = field("Expected"), got = field("Received"), missing = /element\(s\) not found/.test(message), on = target || "the checked value", phrase = {
    toBeVisible: ["is visible", "is not visible"],
    toBeHidden: ["is hidden", "is still visible"],
    toBeEnabled: ["is enabled", "is disabled"],
    toBeDisabled: ["is disabled", "is enabled"],
    toBeChecked: ["is ticked", "is not ticked"],
    toBeEmpty: ["is empty", "is not empty"],
    toBeFocused: ["has focus", "does not have focus"]
  };
  if (phrase[matcher]) {
    let [yes, no] = phrase[matcher], wrong = missing ? "is missing from the page" : not ? yes : no;
    return { expected: `${upper(on)} ${not ? no : yes}.`, actual: `${upper(on)} ${wrong}.`, symptom: `${upper(on)} ${wrong}` };
  }
  if (missing) return { expected: `${upper(on)} ${matcher === "toHaveCount" ? "appears" : `shows ${want ?? "the right value"}`}.`, actual: `${upper(on)} is missing from the page.`, symptom: `${upper(on)} is missing` };
  if (want !== void 0 && got !== void 0) {
    if (matcher === "toHaveCount") return { expected: `${upper(on)} appears ${times(want)}.`, actual: `${upper(on)} appears ${times(got)}.`, symptom: `${upper(on)} appears ${times(got)} instead of ${want}` };
    let kind = { toHaveURL: "The page address", toHaveTitle: "The page title" }[matcher] ?? upper(on), attribute = /^toHaveAttribute/.test(matcher) ? check?.params.expressionArg : void 0, verb = attribute ? `has ${attribute} set to` : /^toHave(URL|Title|Value)|^to(Be|Equal|StrictEqual)$/.test(matcher) || !target ? "is" : "shows", empty = got === '""', pattern = /pattern/i.test(message.match(/^\s*Expected[^:\n]*:/m)?.[0] ?? ""), wanted = pattern ? `text matching ${want}` : want.replace(/^not /, ""), verbNot = not ? verb === "is" ? "is not" : verb === "shows" ? "does not show" : `does not have ${attribute} set to` : pattern && verb === "is" ? "matches" : verb;
    return {
      expected: `${kind} ${verbNot} ${verbNot === "matches" ? want : wanted}.`,
      actual: `${kind} ${empty ? verb === "shows" ? "stays empty" : "is empty" : `${verb} ${got}`}.`,
      symptom: empty ? `${kind} ${verb === "shows" ? "stays empty" : "is empty"}` : not ? `${kind} should not ${verb === "shows" ? "show" : verb === "is" ? "be" : "have"} ${got}` : `${kind} ${verb} ${got} instead of ${wanted}`
    };
  }
  return matcher ? { expected: "", actual: "A checked value is not what the test expects. The difference is under Evidence.", symptom: "A checked value is wrong" } : { expected: "", actual: `The test stopped with an error: ${short(message.split(`
`)[0].replace(/^Error: /, ""), 300)}`, symptom: short(message.split(`
`)[0].replace(/^Error: /, ""), 100) };
}
function caution(trace) {
  let m = trace.failure?.message ?? "";
  if (!trace.failure) return "This trace has no failed check. Fill in what you expected and what went wrong.";
  if (/strict mode violation/.test(m)) return "The locator matches more than one element. This is usually a problem in the test, not the product.";
  if (/ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|ENOTFOUND/.test(m)) return "The app could not be reached. Check the environment before filing this.";
  if (/Test timeout of \d+ms exceeded/.test(m)) return "The whole test ran out of time. The last step below may not be the cause.";
  if (/Target (page|closed)|has been closed|browser has disconnected/i.test(m)) return "The browser closed during the test. Check for a crash or a test problem before filing this.";
  if (failedMethod(m) && /waiting for/.test(m) && !/not visible|not enabled|intercepts/.test(m)) return "The test could not find an element. Check that the page did not simply change its wording or layout.";
}
function curl(n, redact) {
  let quote = (s) => `'${s.replace(/'/g, "'\\''")}'`, args = [`curl -i -X ${n.method} ${quote(redact.text(n.url))}`];
  for (let h of n.authHeaders) args.push(`-H ${quote(`${h}: <your ${h === "cookie" ? "cookie" : "token"}>`)}`);
  if (n.requestBody) {
    let type = /^\s*[[{]/.test(n.requestBody) ? "application/json" : "application/x-www-form-urlencoded";
    args.push(`-H ${quote(`content-type: ${type}`)}`, `-d ${quote(redact.body(n.requestBody).slice(0, 2e3))}`);
  }
  return args.join(` \\
  `);
}
var path = (url) => {
  try {
    let u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}, pathOnly = (url) => path(url).split("?")[0], resolveUrl = (url, base) => {
  try {
    return new URL(url, base || void 0).href;
  } catch {
    return url;
  }
}, origin = (t) => {
  let u = t.network[0]?.url;
  try {
    return u ? new URL(u).origin : "";
  } catch {
    return "";
  }
}, platformName = (p) => ({ linux: "Linux", darwin: "macOS", win32: "Windows" })[p] ?? p, dedupe = (steps) => steps.filter((s, i2) => s !== steps[i2 - 1] || !/^Open /.test(s));
function toMarkdown(r, screenshot) {
  let fence = (lang, body) => {
    let ticks = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return `${ticks}${lang}
${body}
${ticks}`;
  }, out = [`# ${r.title}`, ""];
  if (r.caution && out.push(`> **Check first:** ${r.caution}`, ""), out.push("## Steps to reproduce", "", ...r.steps.length ? r.steps.map((s, i2) => `${i2 + 1}. ${s}`) : ["_No user actions were recorded._"], ""), out.push("## Expected", "", r.expected || "_Fill this in._", "", "## Actual", "", r.actual || "_Fill this in._", ""), screenshot && out.push(`![The page when it failed](${screenshot})`, ""), r.requests.length || r.errors.length || r.showFailure) {
    out.push("## Evidence", ""), r.showFailure && out.push(fence("text", r.failure), "");
    for (let q of r.requests)
      out.push(`**${q.summary}**`, ""), q.request && out.push(`Sent: ${inline(q.request)}`, ""), q.response && out.push(`Received: ${inline(q.response)}`, ""), q.curl && out.push(fence("bash", q.curl), "");
    r.errors.length && out.push("**Browser errors**", "", ...r.errors.map((e) => `- ${inline(e)}`), "");
  }
  return out.push("## Environment", "", "| | |", "|---|---|", ...r.environment.map(([k, v]) => `| ${k} | ${v.replace(/\|/g, "\\|")} |`), ""), out.push("## Add before filing", "", "- [ ] Severity and priority", "- [ ] Build or version", "- [ ] Does it happen every time?", `- [ ] Check ${r.hasScreenshot ? "the text and the screenshot" : "the text"} for private data`, ""), r.test && out.push(`Found by the test "${r.test}".${r.moreFailures ? ` It has ${r.moreFailures} more failed check${r.moreFailures > 1 ? "s" : ""}, not covered here.` : ""}`, ""), out.join(`
`);
}
var inline = (s) => {
  let t = "`".repeat(Math.max(1, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return t.length > 1 ? `${t} ${s} ${t}` : `${t}${s}${t}`;
};

// ../../node_modules/fflate/esm/index.mjs
import { createRequire } from "module";
var require2 = createRequire("/"), _a, Worker, isMarkedAsUntransferable;
try {
  _a = require2("worker_threads"), Worker = _a.Worker, isMarkedAsUntransferable = _a.isMarkedAsUntransferable;
} catch {
}
var u8 = Uint8Array, u16 = Uint16Array, i32 = Int32Array, fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]), fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]), clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]), freb = function(eb, start) {
  for (var b = new u16(31), i2 = 0; i2 < 31; ++i2)
    b[i2] = start += 1 << eb[i2 - 1];
  for (var r = new i32(b[30]), i2 = 1; i2 < 30; ++i2)
    for (var j = b[i2]; j < b[i2 + 1]; ++j)
      r[j] = j - b[i2] << 5 | i2;
  return { b, r };
}, _a = freb(fleb, 2), fl = _a.b, revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0), fd = _b.b, revfd = _b.r, rev = new u16(32768);
for (i = 0; i < 32768; ++i)
  x = (i & 43690) >> 1 | (i & 21845) << 1, x = (x & 52428) >> 2 | (x & 13107) << 2, x = (x & 61680) >> 4 | (x & 3855) << 4, rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
var x, i, hMap = (function(cd, mb, r) {
  for (var s = cd.length, i2 = 0, l = new u16(mb); i2 < s; ++i2)
    cd[i2] && ++l[cd[i2] - 1];
  var le = new u16(mb);
  for (i2 = 1; i2 < mb; ++i2)
    le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i2 = 0; i2 < s; ++i2)
      if (cd[i2])
        for (var sv = i2 << 4 | cd[i2], r_1 = mb - cd[i2], v = le[cd[i2] - 1]++ << r_1, m = v | (1 << r_1) - 1; v <= m; ++v)
          co[rev[v] >> rvb] = sv;
  } else
    for (co = new u16(s), i2 = 0; i2 < s; ++i2)
      cd[i2] && (co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2]);
  return co;
}), flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i, fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1), max = function(a) {
  for (var m = a[0], i2 = 1; i2 < a.length; ++i2)
    a[i2] > m && (m = a[i2]);
  return m;
}, bits = function(d, p, m) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
}, bits16 = function(d, p) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
}, shft = function(p) {
  return (p + 7) / 8 | 0;
}, slc = function(v, s, e) {
  return (s == null || s < 0) && (s = 0), (e == null || e > v.length) && (e = v.length), new u8(v.subarray(s, e));
};
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  // determined by compression function
  "no callback",
  "invalid UTF-8 data",
  "invalid extra field",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data",
  // determined by unknown compression method
  "comment too long"
], err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  if (e.code = ind, Error.captureStackTrace && Error.captureStackTrace(e, err), !nt)
    throw e;
  return e;
}, inflt = function(dat, st, buf, dict) {
  var sl = dat.length, dl = dict ? dict.length : 0, tbts = sl * 8, noBuf = !buf, fst = st.i, resize = noBuf || fst != 2, final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
  if (!sl || final && !lm)
    return noBuf ? new u8(0) : buf.subarray(0, st.b || 0);
  noBuf && (buf = new u8(sl * 3));
  var cbuf = function(l2) {
    var bl = buf.length;
    if (l2 > bl) {
      var nbuf = new u8(Math.max(bl * 2, l2));
      nbuf.set(buf), buf = nbuf;
    }
  };
  do {
    if (!lm) {
      final = bits(dat, pos, 1);
      var type = bits(dat, pos + 1, 3);
      if (pos += 3, type)
        if (type == 1)
          lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
        else if (type == 2) {
          var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4, tl = hLit + bits(dat, pos + 5, 31) + 1;
          pos += 14;
          for (var ldt = new u8(tl), clt = new u8(19), i2 = 0; i2 < hcLen; ++i2)
            clt[clim[i2]] = bits(dat, pos + i2 * 3, 7);
          pos += hcLen * 3;
          for (var clb = max(clt), clbmsk = (1 << clb) - 1, clm = hMap(clt, clb, 1), i2 = 0; i2 < tl; ) {
            var r = clm[bits(dat, pos, clbmsk)];
            pos += r & 15;
            var s = r >> 4;
            if (s < 16)
              ldt[i2++] = s;
            else {
              var c = 0, n = 0;
              for (s == 16 ? (n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i2 - 1]) : s == 17 ? (n = 3 + bits(dat, pos, 7), pos += 3) : s == 18 && (n = 11 + bits(dat, pos, 127), pos += 7); n--; )
                ldt[i2++] = c;
            }
          }
          var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
          lbt = max(lt), dbt = max(dt), lm = hMap(lt, lbt, 1), dm = hMap(dt, dbt, 1);
        } else
          err(1);
      else {
        var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
        if (t > sl) {
          fst && err(0);
          break;
        }
        resize && cbuf(bt + l), buf.set(dat.subarray(s, Math.min(t, s + buf.length - bt)), bt), st.b = bt += l, st.p = pos = t * 8, st.f = final;
        continue;
      }
      if (pos > tbts) {
        fst && err(0);
        break;
      }
    }
    resize && cbuf(bt + 131072);
    for (var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1, lpos = pos; ; lpos = pos) {
      var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
      if (pos += c & 15, pos > tbts) {
        fst && err(0);
        break;
      }
      if (c || err(2), sym < 256)
        buf[bt++] = sym;
      else if (sym == 256) {
        lpos = pos, lm = null;
        break;
      } else {
        var add = sym - 254;
        if (sym > 264) {
          var i2 = sym - 257, b = fleb[i2];
          add = bits(dat, pos, (1 << b) - 1) + fl[i2], pos += b;
        }
        var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
        d || err(3), pos += d & 15;
        var dt = fd[dsym];
        if (dsym > 3) {
          var b = fdeb[dsym];
          dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
        }
        if (pos > tbts) {
          fst && err(0);
          break;
        }
        resize && cbuf(bt + 131072);
        var end = bt + add;
        if (bt < dt) {
          var shift = dl - dt, dend = Math.min(dt, end);
          for (shift + bt < 0 && err(3); bt < dend; ++bt)
            buf[bt] = dict[shift + bt];
        }
        for (; bt < end; ++bt)
          buf[bt] = buf[bt - dt];
      }
    }
    st.l = lm, st.p = lpos, st.b = bt, st.f = final, lm && (final = 1, st.m = lbt, st.d = dm, st.n = dbt);
  } while (!final && (resize || bt < buf.length));
  return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
};
var et = /* @__PURE__ */ new u8(0);
var b2 = function(d, b) {
  return d[b] | d[b + 1] << 8;
}, b4 = function(d, b) {
  return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
}, b8 = function(d, b) {
  return b4(d, b) + b4(d, b + 4) * 4294967296;
};
function inflateSync(data, opts) {
  return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
}
var td = typeof TextDecoder < "u" && /* @__PURE__ */ new TextDecoder(), tds = 0;
try {
  td.decode(et, { stream: !0 }), tds = 1;
} catch {
}
var dutf8 = function(d) {
  for (var r = "", i2 = 0; ; ) {
    var c = d[i2++], eb = (c > 127) + (c > 223) + (c > 239);
    if (i2 + eb > d.length)
      return { s: r, r: slc(d, i2 - 1) };
    eb ? eb == 3 ? (c = ((c & 15) << 18 | (d[i2++] & 63) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023)) : eb & 1 ? r += String.fromCharCode((c & 31) << 6 | d[i2++] & 63) : r += String.fromCharCode((c & 15) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63) : r += String.fromCharCode(c);
  }
};
function strFromU8(dat, latin1) {
  if (latin1) {
    for (var r = "", i2 = 0; i2 < dat.length; i2 += 16384)
      r += String.fromCharCode.apply(null, dat.subarray(i2, i2 + 16384));
    return r;
  } else {
    if (td)
      return td.decode(dat);
    var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
    return r.length && err(8), s;
  }
}
var slzh = function(d, b) {
  return b + 30 + b2(d, b + 26) + b2(d, b + 28);
}, dzs = function(d, u, c) {
  return u ? strFromU8(d) : c ? c(d) : strFromU8(d, !0);
}, rzd = function(e) {
  return new Date((e >> 25) + 1980, (e >> 21 & 15) - 1, e >> 16 & 31, e >> 11 & 31, e >> 5 & 63, (e & 31) << 1);
}, zh = function(d, b, c) {
  var fnl = b2(d, b + 28), efl = b2(d, b + 30), fn = dzs(d.subarray(b + 46, b + 46 + fnl), b2(d, b + 8) & 2048, c), es = b + 46 + fnl, _a2 = z64hs(d, es, efl, b4(d, b + 20), b4(d, b + 24), b4(d, b + 42)), sc = _a2[0], su = _a2[1], off = _a2[2];
  return [b2(d, b + 10), rzd(b4(d, b + 12)), sc, su, fn, es + efl + b2(d, b + 32), b4(d, b + 38), off];
}, z64hs = function(d, b, l, sc, su, off) {
  var nsc = sc == 4294967295, nsu = su == 4294967295, noff = off == 4294967295, e = b + l, nf = nsc + nsu + noff;
  if (nf) {
    for (; b + 4 < e; b += 4 + b2(d, b + 2))
      if (b2(d, b) == 1)
        return [
          nsc ? b8(d, b + 4 + 8 * nsu) : sc,
          nsu ? b8(d, b + 4) : su,
          noff ? b8(d, b + 4 + 8 * (nsu + nsc)) : off,
          1
        ];
  }
  return [sc, su, off, 0];
};
function unzipSync(data, opts) {
  for (var files = /* @__PURE__ */ Object.create(null), l = data.length, e = l - 22; b4(data, e) != 101010256; --e)
    (e < 0 || l - e > 65558) && err(13);
  var c = b2(data, e + 8), o = b4(data, e + 16);
  if (b4(data, e - 20) == 117853008) {
    var ze = b8(data, e - 12);
    b4(data, ze) == 101075792 && (c = b4(data, ze + 32), o = b8(data, ze + 48));
  }
  if (!c)
    return files;
  for (var fltr = opts && opts.filter, fnd = opts && opts.filenameDecoder, i2 = 0; i2 < c; ++i2) {
    var _a2 = zh(data, o, fnd), c_1 = _a2[0], mtm = _a2[1], sc = _a2[2], su = _a2[3], fn = _a2[4], no = _a2[5], ea = _a2[6], off = _a2[7], b = slzh(data, off);
    o = no, (o > l || b + sc > l || c_1 == 8 && su > sc * 1032) && err(13), (!fltr || fltr({
      name: fn,
      compression: c_1,
      mtime: mtm,
      attrs: ea,
      size: sc,
      originalSize: su
    })) && (c_1 ? c_1 == 8 ? files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) }) : err(14, "unknown compression type " + c_1) : files[fn] = slc(data, b, b + sc));
  }
  return files;
}

// src/trace.ts
var ANSI = /\u001b\[[0-9;]*m/g;
function readTrace(zip) {
  let files;
  try {
    files = unzipSync(zip);
  } catch {
    throw new Error("not a readable zip file");
  }
  let names = Object.keys(files).sort(), lines = (name) => strFromU8(files[name]).split(`
`).filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  }), traceFiles = names.filter((n) => n.endsWith(".trace"));
  if (traceFiles.length === 0) throw new Error("no Playwright trace inside this zip");
  let out = { title: "", browser: "", viewport: "", platform: "", baseURL: "", playwright: "", actions: [], network: [], errors: [], moreFailures: 0 }, frames = [], failures = [], agent = "";
  for (let name of traceFiles) {
    let events = lines(name), isRunner = name.endsWith("test.trace") || events[0]?.origin === "testRunner", open = /* @__PURE__ */ new Map(), errorEvents = [];
    for (let e of events)
      if (e.type === "context-options") {
        if (out.playwright ||= e.playwrightVersion ?? "", out.platform ||= e.platform ?? "", e.wallTime && (!out.startedAt || e.wallTime < out.startedAt.getTime()) && (out.startedAt = new Date(e.wallTime)), !isRunner) {
          out.title ||= e.title ?? "", out.browser ||= e.browserName ?? "", out.baseURL ||= e.options?.baseURL ?? "", agent ||= e.options?.userAgent ?? "";
          let v = e.options?.viewport;
          v && (out.viewport ||= `${v.width}\xD7${v.height}${e.options.isMobile ? " (mobile)" : ""}`);
        }
      } else if (e.type === "before")
        open.set(e.callId, e), isRunner || out.actions.push({ time: e.startTime, method: e.method ?? "", params: e.params ?? {}, pageId: e.pageId });
      else if (e.type === "after" && e.error) {
        let start = open.get(e.callId), message = String(e.error.message ?? e.error.error?.message ?? "").replace(ANSI, ""), top = (start?.stack ?? e.error.stack ?? [])[0];
        message && !["hook", "fixture", "test.step"].includes(start?.method) && failures.push({ time: start?.startTime ?? e.endTime, message, location: place(top), method: start?.method ?? "" });
      } else if (e.type === "error") errorEvents.push(e);
      else if (e.type === "screencast-frame") {
        let file = e.sha1 ? `resources/${e.sha1}` : e.file;
        file && frames.push({ time: e.timestamp, file });
      } else if (e.type === "console" && e.messageType === "error")
        out.errors.push({ time: e.time, message: e.text, where: e.location?.url ?? "" });
      else if (e.type === "event" && e.method === "pageError") {
        let err2 = e.params?.error?.error ?? e.params?.error?.value ?? {}, at = String(err2.stack ?? "").match(/https?:\/\/[^\s)]+/)?.[0] ?? e.params?.location?.url ?? "";
        out.errors.push({ time: e.time, message: `${err2.name ? `${err2.name}: ` : ""}${err2.message ?? String(err2)}`, where: at });
      }
    let last = Math.max(0, ...events.map((e) => e.endTime ?? 0));
    for (let e of errorEvents) {
      let message = String(e.message ?? "").replace(ANSI, "");
      failures.some((f) => f.message === message) || failures.push({ time: last, message, location: place(e.stack?.[0]), method: "" });
    }
  }
  for (let name of names.filter((n) => n.endsWith(".network")))
    for (let { snapshot: s } of lines(name)) {
      if (!s?.request) continue;
      let body = (part) => {
        let file = part?._file ?? (part?._sha1 ? `resources/${part._sha1}` : "");
        return /json|text|xml|form/.test(part?.mimeType ?? "") ? part?.text || (files[file] ? strFromU8(files[file]) : "") : "";
      };
      agent ||= s.request.headers?.find((h) => h.name.toLowerCase() === "user-agent")?.value ?? "";
      let contentType = s.response?.content?.mimeType ?? "", failure = s.response?._failureText;
      out.network.push({
        time: s._monotonicTime ?? 0,
        method: s.request.method,
        url: s.request.url,
        status: s.response?.status ?? -1,
        failure,
        authHeaders: (s.request.headers ?? []).map((h) => String(h.name).toLowerCase()).filter((h) => isSecretName(h)),
        requestBody: body(s.request.postData),
        responseBody: body(s.response?.content),
        contentType,
        isApi: s._resourceType ? ["fetch", "xhr"].includes(s._resourceType) || !!s._apiRequest : /json|xml/.test(contentType) && !/svg|html/.test(contentType) || s.request.method !== "GET"
      });
    }
  let unique = [];
  for (let f of failures.sort((a, b) => a.time - b.time)) {
    let same = unique.find((u) => Math.abs(u.time - f.time) < 100 || firstLine(u.message) === firstLine(f.message));
    same ? !same.location && f.location && Object.assign(same, f, { time: same.time }) : unique.push(f);
  }
  out.failure = unique[0], out.moreFailures = Math.max(0, unique.length - 1), out.browser = browserName(out.browser, agent), out.actions.sort((a, b) => a.time - b.time), out.network.sort((a, b) => a.time - b.time), out.errors.sort((a, b) => a.time - b.time);
  let wait = Number(out.failure?.message.match(/(?:Timeout:?|Timed out|timeout)\s+(\d+)\s*ms/)?.[1] ?? 0), until = out.failure ? out.failure.time + wait + 250 : 1 / 0, usable = frames.filter((f) => files[f.file]).sort((a, b) => a.time - b.time), shot = usable.filter((f) => f.time <= until).at(-1) ?? usable.at(-1);
  return shot && (out.screenshot = files[shot.file]), out;
}
var firstLine = (s) => s.trim().split(`
`)[0], place = (frame) => frame?.file ? `${frame.file.replace(/\\/g, "/").split("/").slice(-2).join("/")}:${frame.line}` : "";
function browserName(name, agent) {
  let version = agent.match(/(?:HeadlessChrome|Chrome|Firefox|Version)\/([\d.]+)/)?.[1]?.replace(/(\.0)+$/, "") ?? "";
  return [{ chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" }[name] ?? name, version].filter(Boolean).join(" ");
}

// src/cli.ts
var HELP = `write-bug: turn a Playwright trace into a bug report

Usage
  write-bug <trace.zip>                 Print the report
  write-bug <trace.zip | folder> --out bugs
                                        Save one report and one screenshot per trace

Options
  --out <folder>     Where to save the reports
  --format <name>    markdown (default) or json
  --no-screenshot    Leave the screenshot out
  -h, --help         Show this help

Passwords, tokens and card numbers are hidden in the text. Screenshots are not
changed, so look at them before you share them.
`;
function* traces(path2) {
  let stat = statSync(path2, { throwIfNoEntry: !1 });
  if (!stat) throw new Error(`No such file or folder: ${path2}`);
  if (stat.isFile()) {
    yield path2;
    return;
  }
  for (let e of readdirSync(path2, { withFileTypes: !0 }).sort((a, b) => a.name.localeCompare(b.name)))
    e.isDirectory() && e.name !== "node_modules" ? yield* traces(join(path2, e.name)) : e.isFile() && /trace.*\.zip$/i.test(e.name) && (yield join(path2, e.name));
}
var slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "bug";
function main() {
  let { values: o, positionals } = parseArgs({
    allowPositionals: !0,
    options: { out: { type: "string" }, format: { type: "string", default: "markdown" }, "no-screenshot": { type: "boolean" }, help: { type: "boolean", short: "h" } }
  });
  if (o.help || positionals.length === 0)
    return process.stdout.write(HELP), o.help ? 0 : 2;
  if (!["markdown", "json"].includes(o.format)) throw new Error("--format must be markdown or json");
  let files = [...new Set(positionals.flatMap((p) => [...traces(p)]))];
  if (files.length === 0) throw new Error('No trace zip files found. In playwright.config, set use: { trace: "retain-on-failure" }.');
  if (files.length > 1 && !o.out) throw new Error(`Found ${files.length} traces. Add --out <folder> to save one report for each.`);
  let used = /* @__PURE__ */ new Set(), failed = 0;
  for (let file of files)
    try {
      let trace = readTrace(readFileSync(file)), report = buildReport(trace), render = (shot2) => o.format === "json" ? `${JSON.stringify({ ...report, screenshot: shot2 }, null, 2)}
` : toMarkdown(report, shot2);
      if (!o.out) {
        process.stdout.write(render());
        continue;
      }
      let base = slug(report.test || basename(dirname(file))), name = base;
      for (let i2 = 2; used.has(name); i2++) name = `${base}-${i2}`;
      used.add(name), mkdirSync(o.out, { recursive: !0 });
      let shot = trace.screenshot && !o["no-screenshot"] ? `${name}.${trace.screenshot[0] === 137 ? "png" : "jpg"}` : void 0;
      shot && writeFileSync(join(o.out, shot), trace.screenshot);
      let path2 = join(o.out, `${name}.${o.format === "json" ? "json" : "md"}`);
      writeFileSync(path2, render(shot)), process.stdout.write(`${path2}
  ${report.title}
`);
    } catch (e) {
      failed++, process.stderr.write(`write-bug: ${file}: ${e.message}
`);
    }
  return failed ? 1 : 0;
}
try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`write-bug: ${e.message}
`), process.exitCode = 2;
}
