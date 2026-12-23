#!/usr/bin/env node
// Builds data/hardware.json from the hardware preset list in the live site's public app.js.
// Only the preset table (names, memory, bandwidth) is read; no site code is copied into the output.
//
// Usage:
//   node scripts/extract_hardware.mjs                 # fetch https://canirunlocal.si/app.js
//   node scripts/extract_hardware.mjs path/to/app.js  # read a local copy
//   node scripts/extract_hardware.mjs --check         # exit 1 if data/hardware.json would change
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL = "https://canirunlocal.si/app.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "hardware.json");

const args = process.argv.slice(2);
const check = args.includes("--check");
const localFile = args.find((a) => !a.startsWith("--"));

async function loadAppJs() {
  if (localFile) return fs.readFileSync(localFile, "utf8");
  const res = await fetch(SOURCE_URL, { headers: { "user-agent": "canirunlocal-data-sync" } });
  if (!res.ok) throw new Error(`GET ${SOURCE_URL} -> ${res.status}`);
  return res.text();
}

// Collect the top-level `const` declarations that come before the preset table, plus the table
// itself. Function bodies are skipped, so only plain data expressions are evaluated.
function constDeclarations(src) {
  const lines = src.split("\n");
  const out = [];
  let i = 0;
  let inPresets = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^const\s+[A-Za-z_$][\w$]*\s*=/.test(line)) {
      const block = [line];
      const opens = /[=:]\s*[\[{]\s*(\/\/.*)?$/.test(line);
      if (opens) {
        while (i + 1 < lines.length && !/^[\]}];?\s*$/.test(lines[i + 1])) block.push(lines[++i]);
        if (i + 1 < lines.length) block.push(lines[++i]);
      }
      out.push(block.join("\n"));
      if (/^const\s+PRESETS\s*=/.test(line)) { inPresets = true; break; }
    }
    i++;
  }
  if (!inPresets) throw new Error('could not find "const PRESETS" in app.js');
  return out.join("\n");
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

async function pageSlug(name) {
  const candidates = [slugify(name), slugify(name.replace(/\s*\([^)]*\)\s*$/, ""))];
  for (const s of [...new Set(candidates)]) {
    try {
      const res = await fetch(`https://canirunlocal.si/hw/${s}`, { method: "HEAD", redirect: "manual", headers: { "user-agent": "canirunlocal-data-sync" } });
      if (res.status === 200) return s;
    } catch {}
  }
  return null;
}

// Same classification the site uses for each preset row.
function meta(group, tuple) {
  const [name, mem, bw, u, nodes] = tuple;
  const n = nodes || 1;
  const ryzen = group === "AMD Ryzen AI Max";
  const kind = n > 1 ? (u ? "NVIDIA" : "Apple") : u ? "NVIDIA" : group === "Mac Studio" ? "Apple" : ryzen ? "AMD" : group === "Intel Arc" ? "Intel" : group;
  const unified = kind === "Apple" || !!u || ryzen;
  return { name, mem, bw, kind, unified, nodes: n };
}

function deviceName(name) {
  return name.replace(/\s+\d+GB(?=\s*(?:\(|$))/i, "").replace(/\s{2,}/g, " ").trim();
}

function memoryType(group, kind, unified, nodes) {
  if (nodes > 1) return "pooled unified memory";
  if (group === "AMD Ryzen AI Max") return "unified system memory (LPDDR5X)";
  if (unified && kind === "NVIDIA") return "unified system memory (LPDDR5X)";
  if (unified) return "unified memory";
  return "VRAM";
}

const src = await loadAppJs();
const ctx = {};
vm.createContext(ctx);
const code = constDeclarations(src) + "\nglobalThis.__PRESETS = PRESETS;";
vm.runInContext(code, ctx, { timeout: 2000 });
const presets = ctx.__PRESETS;

const hardware = [];
for (const [group, rows] of Object.entries(presets)) {
  for (const tuple of rows) {
    const r = meta(group, tuple);
    for (const v of [r.mem, r.bw]) if (typeof v !== "number" || !(v > 0)) throw new Error(`bad numeric value in row ${r.name}`);
    const entry = {
      name: r.name,
      device: deviceName(r.name),
      group,
      vendor: r.kind,
      memory_gb: r.mem,
      memory_type: memoryType(group, r.kind, r.unified, r.nodes),
      bandwidth_gbs: r.bw,
      unified_memory: r.unified,
      nodes: r.nodes,
    };
    if (r.nodes > 1) {
      entry.memory_gb_per_node = r.mem;
      entry.memory_gb_total = r.mem * r.nodes;
      delete entry.memory_gb;
    }
    const slug = await pageSlug(r.name);
    entry.page = slug ? `https://canirunlocal.si/hw/${slug}` : null;
    hardware.push(entry);
  }
}

const doc = {
  source: `${SOURCE_URL} (hardware preset list used by the checker on https://canirunlocal.si)`,
  notes: "memory_gb is the sticker capacity (VRAM for discrete GPUs, unified memory for Macs, Ryzen AI Max and DGX Spark). Clusters list memory per node and in total. bandwidth_gbs is peak memory bandwidth from the vendor spec. The checker counts less than the sticker capacity as usable; see the README.",
  count: hardware.length,
  hardware,
};
const text = JSON.stringify(doc, null, 2) + "\n";

if (check) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (current !== text) {
    console.error("hardware.json is out of date");
    process.exit(1);
  }
  console.log("hardware.json is up to date");
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${OUT} (${hardware.length} entries)`);
}
