
const API_URL = "https://bcast.pankajchain.com:7768/VOTSBroadcastStreaming/Services/xml/GetLiveRateByTemplateID/pankajchain";
const REFRESH_MS = 5000;

const $ = id => document.getElementById(id);

let rates = [];
let previous = {};
let history = {};
let selectedChart = "6338";
let fetching = false;

// Formatting
const USD_IDS = ["6308", "6309"];

const formatINR = value => {
  const n = Number(value);
  return Number.isFinite(n)
    ? "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 3 })
    : value;
};

const formatUSD = value => {
  const n = Number(value);
  return Number.isFinite(n)
    ? "$" + n.toLocaleString("en-US", { maximumFractionDigits: 3 })
    : value;
};

function money(value, id) {
  return USD_IDS.includes(String(id))
    ? formatUSD(value)
    : formatINR(value);
}

function parseRates(raw) {
  let content = raw.trim();

  if (content.startsWith("<")) {
    const xml = new DOMParser().parseFromString(content, "text/xml");
    if (xml.querySelector("parsererror")) throw new Error("Invalid XML response");

    const rows = [...xml.querySelectorAll("Rate, rate, Row, row, Table, table")];

    if (rows.length) {
      content = rows.map(row => row.textContent.trim()).join("\n");
    } else {
      content = xml.documentElement.textContent.trim();
    }
  }

  return content.split(/\r?\n/).map(line => {
    const fields = line.includes("\t")
      ? line.split("\t").map(x => x.trim()).filter(Boolean)
      : line.trim().split(/\s{2,}/).map(x => x.trim()).filter(Boolean);

    if (fields.length < 6 || !/^\d+$/.test(fields[0])) return null;

    const [id, name, buy, sell, high, low] = fields;
    return { id, name, buy, sell, high, low };
  }).filter(Boolean).filter(r =>
    !r.name.toLowerCase().includes("do not delete")
  );
}

// Connection status
function setStatus(connected, message) {
  $("status").textContent = message;
  $("statusDot").className = connected
    ? "h-2 w-2 rounded-full bg-emerald-400"
    : "h-2 w-2 rounded-full bg-red-400";
}

// Price colors
function movement(id, field, value) {
  const old = previous[id + field];
  const current = Number(value);

  if (old === undefined || !Number.isFinite(current)) return "text-slate-200";
  if (current > old) return "text-emerald-400";
  if (current < old) return "text-red-400";
  return "text-slate-200";
}

function storePrevious() {
  rates.forEach(r => {
    ["buy", "sell"].forEach(field => {
      const value = Number(r[field]);
      if (Number.isFinite(value)) previous[r.id + field] = value;
    });
  });
}

// Overview
function renderOverview() {
  const gold = rates.find(r => r.id === "6308");
  const silver = rates.find(r => r.id === "6309");
  const inr = rates.find(r => r.id === "6310");

  $("gold").textContent = gold ? formatUSD(gold.buy) : "$---";
  $("silver").textContent = silver ? formatUSD(silver.buy) : "$---";
  $("inr").textContent = inr ? formatINR(inr.buy) : "₹---";
}

// Instruments
function renderRates() {
  const query = $("search").value.toLowerCase();

  const filtered = rates.filter(r =>
    r.name.toLowerCase().includes(query) || r.id.includes(query)
  );

  $("count").textContent = filtered.length;
  $("empty").classList.toggle("hidden", filtered.length > 0);

  $("desktopRates").innerHTML = filtered.map(r => `
    <tr class="transition hover:bg-white/[0.025]">
      <td class="px-5 py-4 text-xs font-semibold text-slate-300">${escapeHTML(r.name)}</td>
      <td class="px-4 py-4 text-right font-mono text-xs ${movement(r.id, "buy", r.buy)}">${escapeHTML(money(r.buy, r.id))}</td>
      <td class="px-4 py-4 text-right font-mono text-xs ${movement(r.id, "sell", r.sell)}">${escapeHTML(money(r.sell, r.id))}</td>
      <td class="px-4 py-4 text-right font-mono text-xs text-emerald-400/70">${escapeHTML(money(r.high, r.id))}</td>
      <td class="px-5 py-4 text-right font-mono text-xs text-red-400/70">${escapeHTML(money(r.low, r.id))}</td>
    </tr>
  `).join("");

  $("mobileRates").innerHTML = filtered.map(r => `
    <div class="p-4">
      <div class="mb-3 text-xs font-bold leading-relaxed text-slate-200">${escapeHTML(r.name)}</div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <p class="text-[9px] uppercase tracking-widest text-slate-500">Buy</p>
          <p class="mt-1 font-mono text-sm font-semibold ${movement(r.id, "buy", r.buy)}">${escapeHTML(money(r.buy, r.id))}</p>
        </div>
        <div class="text-right">
          <p class="text-[9px] uppercase tracking-widest text-slate-500">Sell</p>
          <p class="mt-1 font-mono text-sm font-semibold ${movement(r.id, "sell", r.sell)}">${escapeHTML(money(r.sell, r.id))}</p>
        </div>
      </div>
      <div class="mt-3 flex gap-5 border-t border-white/[0.05] pt-2 text-[10px]">
        <span class="text-slate-500">High <b class="ml-1 font-mono text-emerald-400/70">${escapeHTML(money(r.high, r.id))}</b></span>
        <span class="text-slate-500">Low <b class="ml-1 font-mono text-red-400/70">${escapeHTML(money(r.low, r.id))}</b></span>
      </div>
    </div>
  `).join("");
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  })[c]);
}

// Rolling chart
function recordHistory() {
  rates.forEach(r => {
    const price = Number(r.sell);
    if (!Number.isFinite(price)) return;

    if (!history[r.id]) history[r.id] = [];

    const points = history[r.id];
    points.push({ price, time: Date.now() });

    if (points.length > 300) points.shift();
  });
}

function drawChart() {
  const rate = rates.find(r => r.id === selectedChart);
  const points = history[selectedChart] || [];

  $("chartName").textContent = rate ? rate.name : "Waiting for data";
  $("chartSamples").textContent = points.length + " data points";
  $("chartPrice").textContent = rate
    ? money(rate.sell, rate.id)
    : "₹---";

  $("chartEmpty").classList.toggle("hidden", points.length > 0);

  if (!points.length) {
    $("chartLine").setAttribute("d", "");
    $("chartArea").setAttribute("d", "");
    return;
  }

  const values = points.map(p => p.price);
  let min = Math.min(...values);
  let max = Math.max(...values);

  const padding = Math.max((max - min) * 0.15, max * 0.0001);
  min -= padding;
  max += padding;

  const coords = values.map((v, i) => ({
    x: points.length === 1 ? 350 : (i / (points.length - 1)) * 700,
    y: 165 - ((v - min) / (max - min)) * 135
  }));

  const path = coords.map((p, i) =>
    `${i === 0 ? "M" : "L"} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`
  ).join(" ");

  const area = path + ` L 700 180 L 0 180 Z`;

  $("chartLine").setAttribute("d", path);
  $("chartArea").setAttribute("d", area);

  const last = coords[coords.length - 1];
  $("chartPoint").setAttribute("cx", last.x);
  $("chartPoint").setAttribute("cy", last.y);
}

$("chartSelect").addEventListener("change", e => {
  selectedChart = e.target.value;
  drawChart();
});

function render() {
  renderOverview();
  renderRates();
  drawChart();
}

// Fetch
async function fetchRates() {
  if (fetching) return;
  fetching = true;

  try {
    const response = await fetch(API_URL, {
      cache: "no-store"
    });

    if (!response.ok) throw new Error("HTTP " + response.status);

    const raw = await response.text();
    const parsed = parseRates(raw);

    if (!parsed.length) throw new Error("Empty or invalid response");

    rates = parsed;

    if (!rates.some(r => r.id === selectedChart)) {
      selectedChart = rates.find(r => r.id === "6338")
        ? "6338" : rates[0].id;
      $("chartSelect").value = selectedChart;
    }

    recordHistory();
    render();
    storePrevious();

    setStatus(true, "Connected");
    $("updated").textContent = new Date().toLocaleTimeString("en-IN");

  } catch (error) {
    console.error("Market feed error:", error);
    setStatus(false, "Disconnected");

    if (!rates.length) {
      $("desktopRates").innerHTML = `
        <tr><td colspan="5" class="p-8 text-center text-xs text-red-400">
          Unable to load rates. Check API and CORS permissions.
        </td></tr>`;
    }
  } finally {
    fetching = false;
  }
}

// Controls
$("search").addEventListener("input", renderRates);
$("refresh").addEventListener("click", fetchRates);

function clock() {
  $("clock").textContent = new Date().toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour12: false
  });
}

clock();
setInterval(clock, 1000);

fetchRates();
setInterval(fetchRates, REFRESH_MS);
