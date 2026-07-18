// QuoteLane — freight quote email parser + margin engine for small brokers (stateless)
const express = require('express');

const EQUIPMENT = [
  { key: 'reefer', label: 'Reefer', kw: ['reefer', 'refrigerated', 'temp control', 'temperature', 'frozen', 'chilled', '-10', '34 degrees'], base: 2.85 },
  { key: 'flatbed', label: 'Flatbed', kw: ['flatbed', 'step deck', 'stepdeck', 'rgn', 'lowboy', 'conestoga', 'tarp'], base: 2.65 },
  { key: 'van', label: 'Dry van', kw: ['dry van', 'van', '53', 'pallets', 'boxes', 'dryvan'], base: 2.15 },
  { key: 'ltl', label: 'LTL / partial', kw: ['ltl', 'partial', 'few pallets', '2 pallets', '3 pallets', '4 pallets'], base: 1.6 },
];
const ACCESSORIALS = [
  ['liftgate', 'Liftgate required', 75],
  ['hazmat', 'Hazmat', 250],
  ['team', 'Team drivers', 600],
  ['tarp', 'Tarping', 90],
  ['detention', 'Likely detention (noted)', 0],
  ['appointment', 'Appointment scheduling', 50],
  ['expedite', 'Expedited service', 400],
  ['residential', 'Residential delivery', 120],
  ['inside delivery', 'Inside delivery', 150],
  ['overweight', 'Overweight/permit load', 500],
];
// Rough demo distance table between common freight hubs (miles)
const HUBS = { chicago: [41.85,-87.65], atlanta: [33.75,-84.39], dallas: [32.78,-96.80], 'los angeles': [34.05,-118.24], laredo: [27.51,-99.51], 'new york': [40.71,-74.01], newark: [40.73,-74.17], miami: [25.76,-80.19], seattle: [47.61,-122.33], denver: [39.74,-104.99], memphis: [35.15,-90.05], columbus: [39.96,-83.00], houston: [29.76,-95.37], phoenix: [33.45,-112.07], minneapolis: [44.98,-93.27], 'kansas city': [39.10,-94.58], detroit: [42.33,-83.05], charlotte: [35.23,-80.84], indianapolis: [39.77,-86.16], nashville: [36.16,-86.78], 'st louis': [38.63,-90.20], toronto: [43.65,-79.38], savannah: [32.08,-81.09], jacksonville: [30.33,-81.66], philadelphia: [39.95,-75.17], boston: [42.36,-71.06], portland: [45.52,-122.68], 'salt lake city': [40.76,-111.89], albuquerque: [35.08,-106.65], 'el paso': [31.76,-106.49] };
function dist(a, b) {
  const R = 3959, toR = (d) => d * Math.PI / 180;
  const dLat = toR(b[0]-a[0]), dLon = toR(b[1]-a[1]);
  const h = Math.sin(dLat/2)**2 + Math.cos(toR(a[0]))*Math.cos(toR(b[0]))*Math.sin(dLon/2)**2;
  return Math.round(2*R*Math.asin(Math.sqrt(h)) * 1.18); // 1.18 road factor
}

function parseEmail(text) {
  const t = text.toLowerCase();
  const eq = EQUIPMENT.map(e => ({ ...e, hits: e.kw.filter(k => t.includes(k)).length })).sort((a,b)=>b.hits-a.hits);
  const equipment = eq[0].hits > 0 ? eq[0] : EQUIPMENT[2]; // default dry van
  const weight = (t.match(/([\d,]+(?:\.\d+)?)\s?(?:lbs|lb|pounds|#)\b/) || [])[1];
  const pallets = (t.match(/(\d+)\s?(?:pallets|plts|skids)/) || [])[1];
  const dateM = text.match(/\b(?:pick\s?up|pu|ready|ship(?:ping)?)\s*(?:date|on|:)?\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|monday|tuesday|wednesday|thursday|friday|tomorrow|today)/i);
  const found = Object.keys(HUBS).filter(c => t.includes(c));
  let origin = null, destination = null;
  if (found.length >= 2) {
    const idxs = found.map(c => ({ c, i: t.indexOf(c) })).sort((a, b) => a.i - b.i);
    origin = idxs[0].c; destination = idxs[idxs.length - 1].c;
  } else if (found.length === 1) origin = found[0];
  const miles = origin && destination ? dist(HUBS[origin], HUBS[destination]) : null;
  const acc = ACCESSORIALS.filter(([k]) => t.includes(k));
  const temp = (t.match(/(-?\d+)\s?(?:°|degrees|deg)\b/) || [])[1];
  const hazmatUN = (text.match(/\bUN\s?\d{4}\b/i) || [])[0];
  return { equipment, weight, pallets, date: dateM ? dateM[1] : null, origin, destination, miles, acc, temp, hazmatUN,
    missing: [!origin && 'origin city', !destination && 'destination city', !weight && 'weight', !dateM && 'pickup date'].filter(Boolean) };
}

function priceIt(p, marginPct) {
  if (!p.miles) return null;
  let linehaul = p.miles * p.equipment.base;
  const accTotal = p.acc.reduce((s, [,,c]) => s + c, 0);
  const fuel = p.miles * 0.42;
  const carrierCost = Math.round(linehaul + fuel + accTotal);
  const sell = Math.round(carrierCost * (1 + marginPct / 100));
  return { carrierCost, sell, margin: sell - carrierCost, rpm: (sell / p.miles).toFixed(2) };
}

const SAMPLE = `Subject: Need rate — Chicago to Atlanta reefer

Hey, do you have a truck for a load picking up 7/21?

Pickup: Chicago IL (shipper near Cicero)
Deliver: Atlanta GA — appointment required at the DC
26 pallets frozen chicken, 38,500 lbs, keep at -10 degrees
Liftgate NOT needed, but driver must check in 1hr early.
Also heads up it's likely detention at the receiver, they're slow.

Need the rate today if possible, load ships Monday.
Thanks, Dana — Midwest Foods Logistics`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const CSS = `
:root{--bg:#101418;--panel:#181e25;--line:#2a333e;--ink:#e9eef4;--dim:#8a97a5;--orange:#ff8a3d;--orange-soft:#3a2717;--cyan:#37c3dd;--green:#3ddc97;--green-soft:#12352a;--red:#ff5d6c;--red-soft:#3a1b26;--amber:#ffb454;--font:"Avenir Next","Segoe UI",-apple-system,Helvetica,Arial,sans-serif;--mono:ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font);line-height:1.55}
a{color:var(--cyan);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:980px;margin:0 auto;padding:0 22px}
nav{background:#0b0f13;border-bottom:1px solid var(--line)}nav .wrap{display:flex;align-items:center;gap:22px;height:60px}
.logo{font-weight:800;font-size:1.15rem;color:var(--ink);display:flex;align-items:center;gap:9px}.logo:hover{text-decoration:none}
.mark{width:26px;height:26px;border-radius:6px;background:var(--orange);color:#101418;display:inline-flex;align-items:center;justify-content:center;font-weight:800}
nav a.nl{color:var(--dim)}.spacer{flex:1}
.btn{display:inline-block;background:var(--orange);color:#101418;font-weight:800;padding:10px 18px;border-radius:8px;border:none;font-size:.95rem;cursor:pointer;font-family:var(--font)}
.btn:hover{filter:brightness(1.1);text-decoration:none}.btn.ghost{background:transparent;border:1.5px solid var(--line);color:var(--ink)}.btn.small{padding:6px 12px;font-size:.85rem}
.hero{padding:74px 0 60px}
.hero h1{font-size:2.7rem;line-height:1.1;letter-spacing:-.02em;margin:0 0 16px;max-width:680px}.hero h1 em{font-style:normal;color:var(--orange)}
.hero p{color:var(--dim);font-size:1.13rem;max-width:600px;margin:0 0 26px}
.statrow{display:flex;gap:40px;flex-wrap:wrap;margin-top:36px}.statrow b{display:block;font-size:1.6rem;color:var(--orange)}.statrow span{color:var(--dim);font-size:.88rem}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:24px;margin-top:18px}.panel h3{margin-top:0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:16px;margin-top:26px}
.kicker{text-transform:uppercase;letter-spacing:.12em;font-size:.75rem;font-weight:700;color:var(--orange);margin:40px 0 6px}
h2.t{font-size:1.7rem;margin:0 0 10px}
textarea,input,select{width:100%;padding:11px 13px;border:1.5px solid var(--line);border-radius:8px;font-size:.95rem;font-family:var(--font);background:#0b0f13;color:var(--ink)}
textarea{min-height:190px;resize:vertical;font-family:var(--mono);font-size:.87rem}
textarea:focus,input:focus{outline:none;border-color:var(--orange)}
label.f{display:block;font-weight:700;font-size:.85rem;margin:12px 0 5px;color:var(--dim)}
.tag{display:inline-block;padding:2px 10px;border-radius:99px;font-size:.76rem;font-weight:700;margin:2px 3px 2px 0}
.tag.orange{background:var(--orange-soft);color:var(--orange)}.tag.green{background:var(--green-soft);color:var(--green)}.tag.red{background:var(--red-soft);color:var(--red)}.tag.dim{background:#232b34;color:var(--dim)}
.kv{display:grid;grid-template-columns:170px 1fr;gap:7px 16px;font-size:.93rem}.kv dt{color:var(--dim)}.kv dd{margin:0;font-weight:600}
.big{font-size:2.2rem;font-weight:800;color:var(--green)}
pre.doc{background:#0b0f13;border:1px solid var(--line);border-radius:9px;padding:18px;white-space:pre-wrap;font-family:var(--font);font-size:.9rem;line-height:1.6}
.footer{color:var(--dim);font-size:.85rem;border-top:1px solid var(--line);margin-top:70px;padding:30px 0}
@media(max-width:640px){.hero h1{font-size:2rem}.kv{grid-template-columns:1fr}}`;
const page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="QuoteLane — paste a messy freight quote-request email, get structured load data, a costed rate with your margin, and a professional quote reply in seconds.">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='%23ff8a3d'/><path d='M3 15h12v-5h3l3 3v2h-2a2 2 0 11-4 0H9a2 2 0 11-4 0H3v-0z' fill='%23101418' transform='translate(0 -2)'/></svg>">
<style>${CSS}</style></head><body>
<nav><div class="wrap"><a class="logo" href="/"><span class="mark">Q</span>QuoteLane</a>
<div class="spacer"></div><a class="nl" href="/whitepaper">Whitepaper</a><a class="btn small" href="/#try">Parse a request</a></div></nav>
${body}
<div class="footer"><div class="wrap"><b style="color:var(--ink)">QuoteLane</b> — from inbox to quoted in 60 seconds. Demo deployment: rates are illustrative demo benchmarks, verify before quoting; nothing is stored.</div></div></body></html>`;

const app = express();
app.use(express.urlencoded({ extended: true, limit: '200kb' }));

app.get('/', (req, res) => {
  const prefill = req.query.demo ? SAMPLE : '';
  res.send(page('QuoteLane — quote freight emails in 60 seconds', `
<div class="hero"><div class="wrap">
<h1>The load goes to whoever <em>quotes first.</em></h1>
<p>Small brokerages live in email — messy quote requests, retyped into TMS fields, priced by gut, answered too late. QuoteLane parses any quote-request email into structured load data, prices the lane with your margin, and drafts the reply. Speed is the whole game.</p>
<a class="btn" href="#try">Parse a quote request</a> &nbsp; <a class="btn ghost" href="/?demo=1#try">Load a sample email</a>
<div class="statrow">
<div><b>15 min</b><span>typical manual quote turnaround</span></div>
<div><b>60 sec</b><span>with QuoteLane</span></div>
<div><b>#1</b><span>win factor in spot freight: response speed</span></div>
</div></div></div>
<div class="wrap">
<div class="kicker" id="try">Try it</div><h2 class="t">Paste the email exactly as it arrived</h2>
<div class="panel">
<form method="post" action="/parse">
<textarea name="email" required minlength="30" placeholder="Paste the shipper's quote-request email here…">${esc(prefill)}</textarea>
<div style="display:flex;gap:14px;align-items:flex-end;margin-top:12px;flex-wrap:wrap">
<div style="width:150px"><label class="f">Target margin %</label><input name="margin" type="number" value="15" min="1" max="60"></div>
<button class="btn">Parse & price</button>
<span style="color:var(--dim);font-size:.85rem">Nothing stored. Demo rates are illustrative benchmarks per equipment type.</span>
</div></form></div>
<div class="kicker">Why it wins</div><h2 class="t">Three jobs, one paste</h2>
<div class="grid">
<div class="panel"><h3>Extraction</h3><p style="color:var(--dim)">Origin, destination, equipment, weight, pallets, temps, hazmat, accessorials, pickup dates — pulled from prose, no retyping.</p></div>
<div class="panel"><h3>Pricing</h3><p style="color:var(--dim)">Lane mileage, equipment base rates, fuel and accessorial adders, your margin on top — a defensible number, not a guess.</p></div>
<div class="panel"><h3>The reply</h3><p style="color:var(--dim)">A clean, professional quote email ready to send — with missing-info questions included automatically.</p></div>
</div></div>`));
});

app.post('/parse', (req, res) => {
  const text = (req.body.email || '').slice(0, 20000);
  if (text.trim().length < 30) return res.redirect('/');
  const marginPct = Math.min(Math.max(parseFloat(req.body.margin) || 15, 1), 60);
  const p = parseEmail(text);
  const priced = priceIt(p, marginPct);
  const cap = (s) => s ? s.replace(/\b\w/g, c => c.toUpperCase()) : s;
  const reply = `Subject: Rate quote — ${cap(p.origin) || '[origin]'} → ${cap(p.destination) || '[destination]'} (${p.equipment.label})

Hi,

Thanks for the opportunity — here's our quote for this load:

• Lane: ${cap(p.origin) || '[origin]'} → ${cap(p.destination) || '[destination]'}${p.miles ? ` (~${p.miles} mi)` : ''}
• Equipment: ${p.equipment.label}${p.temp ? ` @ ${p.temp}°` : ''}
• ${p.pallets ? p.pallets + ' pallets, ' : ''}${p.weight ? p.weight + ' lbs' : 'weight TBC'}
• Pickup: ${p.date || 'TBC'}
${p.acc.length ? '• Includes: ' + p.acc.map(a => a[1]).join(', ') + '\n' : ''}
All-in rate: ${priced ? '$' + priced.sell.toLocaleString() : '[pending missing details below]'}${priced ? ` ($${priced.rpm}/mi)` : ''}

${p.missing.length ? `To firm this up we just need: ${p.missing.join(', ')}.\n\n` : ''}Rate valid 24 hours, subject to truck availability at time of booking. We can have a carrier assigned within the hour of your go-ahead.

Best,
[Your name] · [Brokerage] · MC# [____]`;
  res.send(page('Parsed quote · QuoteLane', `
<div class="wrap" style="padding-top:36px;max-width:860px">
<div class="kicker"><a href="/">← Parse another</a></div>
<h2 class="t">Structured load & rate</h2>
<div class="panel"><div style="display:flex;gap:34px;flex-wrap:wrap">
<dl class="kv" style="flex:1;min-width:280px">
<dt>Lane</dt><dd>${cap(p.origin) || '<span class="tag red">origin?</span>'} → ${cap(p.destination) || '<span class="tag red">destination?</span>'}${p.miles ? ` <span style="color:var(--dim)">~${p.miles} mi</span>` : ''}</dd>
<dt>Equipment</dt><dd><span class="tag orange">${p.equipment.label}</span>${p.temp ? ` <span class="tag dim">${esc(p.temp)}°</span>` : ''}${p.hazmatUN ? ` <span class="tag red">${esc(p.hazmatUN)}</span>` : ''}</dd>
<dt>Load</dt><dd>${p.pallets ? p.pallets + ' pallets · ' : ''}${p.weight ? esc(p.weight) + ' lbs' : '<span style="color:var(--dim)">weight not stated</span>'}</dd>
<dt>Pickup</dt><dd>${p.date ? esc(p.date) : '<span style="color:var(--dim)">not stated</span>'}</dd>
<dt>Accessorials</dt><dd>${p.acc.length ? p.acc.map(a => `<span class="tag dim">${a[1]}${a[2] ? ' +$' + a[2] : ''}</span>`).join('') : '<span style="color:var(--dim)">none detected</span>'}</dd>
<dt>Missing info</dt><dd>${p.missing.length ? p.missing.map(m => `<span class="tag red">${m}</span>`).join('') : '<span class="tag green">complete request</span>'}</dd>
</dl>
${priced ? `<div style="min-width:210px"><div style="color:var(--dim);font-size:.85rem">Sell rate (@${marginPct}% margin)</div>
<div class="big">$${priced.sell.toLocaleString()}</div>
<div style="color:var(--dim);font-size:.88rem;line-height:1.8">$${priced.rpm}/mi all-in<br>Est. carrier cost $${priced.carrierCost.toLocaleString()}<br>Your margin <b style="color:var(--green)">$${priced.margin.toLocaleString()}</b></div></div>` : `<div style="min-width:210px;color:var(--dim)">Add missing lane details to price this load.</div>`}
</div></div>
<div class="panel"><h3>Drafted quote reply</h3><pre class="doc">${esc(reply)}</pre></div>
</div>`));
});

const WHITEPAPER = `QUOTELANE — WHITEPAPER
The quoting copilot for small freight brokerages · July 2026

THE PROBLEM
US freight brokerage is a ~$250B industry with more than 20,000 licensed brokerages — and outside the top 100, quoting still works like 2005: a shipper emails three brokers a messy paragraph; someone retypes it into a TMS or spreadsheet; someone prices it from memory; and the reply goes out in 15-45 minutes if the office isn't slammed. In spot freight the first credible quote usually wins, so slow quoting is silent revenue leakage. Industry coverage through 2026 (FreightWaves, Freightos) documents AI quietly taking over inbox workflows at large forwarders — enterprise tools exist, priced and shaped for enterprises. The 10-person brokerage has nothing.

THE SOLUTION
QuoteLane is a single paste: the quote-request email goes in, and out comes (1) structured load data — lane, equipment, weight, pallets, temperature, hazmat, accessorials, pickup date — with missing fields flagged; (2) a priced rate: lane mileage, equipment-tier base rates, fuel and accessorial adders, the broker's target margin on top; and (3) a professional quote reply, including the follow-up questions for whatever the shipper forgot to say. Sixty seconds, no retyping. The live demo uses QuoteLane's deterministic parsing engine and illustrative benchmark rates; production connects live market-rate APIs (DAT/Greenscreens-class) and the brokerage's LLM key, and auto-ingests a quotes@ inbox.

WHY NOW
The 2025-26 freight recession compressed broker margins — win-rate on quotes is the survival metric. AI made unstructured-email parsing a commodity. And incumbent enterprise quoting tools have left the long tail exposed: brokers will pay for speed they can feel on day one.

MARKET
20,000+ US brokerages plus freight forwarders globally; even 5,000 small brokerages at $149-$399/mo is a $10-25M ARR beachhead, with expansion into carrier-side quoting and shipper portals. Buyer: the broker-owner; time-to-value: the first email they paste.

BUSINESS MODEL
$149/mo per seat (paste + parse + price), $399/mo per office (inbox auto-ingest, rate-API integration, TMS push). Free tier: 15 parses/month.

SOURCES
- Freightos (2026): AI in freight inbox workflows: freightos.com/freight-resources/ai-in-freight-workflows-automation/
- FreightWaves (2026): how brokers succeed in 2026: freightwaves.com/news/how-freight-brokers-can-succeed-in-2026-a-strategic-guide-to-resilience
- Truckstop (2026): AI freight-broker workflows: truckstop.com/blog/ai-for-freight-broker-workflows/`;

app.get('/whitepaper', (req, res) => res.send(page('Whitepaper · QuoteLane', `<div class="wrap" style="padding-top:36px;max-width:760px"><div class="panel"><pre class="doc">${esc(WHITEPAPER)}</pre></div></div>`)));
app.use((req, res) => res.status(404).send(page('Not found', `<div class="wrap" style="padding-top:60px"><div class="panel">Page not found. <a href="/">Home</a></div></div>`)));

if (require.main === module) app.listen(process.env.PORT || 3013, () => console.log('QuoteLane on :' + (process.env.PORT || 3013)));
module.exports = app;
