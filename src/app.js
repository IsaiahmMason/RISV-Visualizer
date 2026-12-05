const $ = (id) => document.getElementById(id);
const hex = (n) => "0x" + n.toString(16);

let instructions = [];   // last successful compile
let selected = null;     // persistent (click):   {type: "line"|"addr", value}
let hover = null;        // temporary (mouse over)

function showMessage(kind, text) {
  const box = $("message");
  box.className = kind;
  box.textContent = text;          // text, never HTML (design doc 7.4)
  box.hidden = false;
}

function showEditor(editing) {
  $("source").hidden = !editing;
  $("srcview").hidden = editing;
  $("edit").hidden = editing;
}

function clearAll() {
  $("message").hidden = true;
  $("note").hidden = true;
  $("asm").replaceChildren();
  $("mc").replaceChildren();
  $("srcview").replaceChildren();
  instructions = [];
  selected = null;
  hover = null;
}

function addRow(parent, addr, text) {
  const div = document.createElement("div");
  div.className = "row";
  div.dataset.addr = addr;
  div.textContent = text;
  parent.appendChild(div);
}

function buildSourceView(text) {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  lines.forEach((code, i) => {
    const row = document.createElement("div");
    row.className = "srcline";
    row.dataset.line = i + 1;                 // one-based, like the compiler
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = i + 1;
    const body = document.createElement("span");
    body.textContent = code;
    row.append(num, body);
    $("srcview").appendChild(row);
  });
}

// ---- highlighting (design doc 7.2) ----

function applyHighlight() {
  document.querySelectorAll(".hl").forEach((e) => e.classList.remove("hl"));
  const note = $("note");
  note.hidden = true;

  const active = hover || selected;           // hover wins temporarily
  if (!active) return;

  let lines = [], addrs = [];
  if (active.type === "line") {
    lines = [active.value];
    addrs = instructions.filter((i) => i.source_line === active.value)
                        .map((i) => i.address);
    if (addrs.length === 0) {
      note.textContent = `No instructions map to line ${active.value} ` +
        "(the compiler may have removed or merged it).";
      note.hidden = false;
    }
  } else {
    addrs = [active.value];
    const ins = instructions.find((i) => i.address === active.value);
    if (ins && ins.source_line !== null) {
      lines = [ins.source_line];
    } else {
      note.textContent = "No source line is mapped to this instruction.";
      note.hidden = false;
    }
  }

  for (const n of lines)
    document.querySelectorAll(`.srcline[data-line="${n}"]`)
      .forEach((e) => e.classList.add("hl"));
  for (const a of addrs)
    document.querySelectorAll(`.row[data-addr="${a}"]`)
      .forEach((e) => e.classList.add("hl"));
}

function keyOf(event) {
  const el = event.target.closest(".srcline, .row");
  if (!el) return null;
  if (el.dataset.line) return { type: "line", value: Number(el.dataset.line) };
  return { type: "addr", value: Number(el.dataset.addr) };
}

const same = (a, b) => a && b && a.type === b.type && a.value === b.value;

for (const id of ["srcview", "asm", "mc"]) {
  const pane = $(id);
  pane.addEventListener("mouseover", (e) => { hover = keyOf(e); applyHighlight(); });
  pane.addEventListener("mouseleave", () => { hover = null; applyHighlight(); });
  pane.addEventListener("click", (e) => {
    const k = keyOf(e);
    if (!k) return;
    selected = same(k, selected) ? null : k;   // click again to clear
    applyHighlight();
  });
}

// ---- compile ----

async function compile() {
  clearAll();
  let res, data;
  try {
    res = await fetch("/api/compile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: $("source").value, optimization: $("opt").value }),
    });
    data = await res.json();
  } catch (e) {
    showEditor(true);
    showMessage("error", "Could not reach the server.");
    return;
  }

  if (!res.ok) {
    showEditor(true);
    showMessage("error", "Request error: " + (data.message || res.status));
    return;
  }
  if (!data.success) {
    showEditor(true);
    showMessage("error", "Compilation failed:\n" + data.diagnostics.join("\n"));
    return;
  }

  instructions = data.instructions;
  buildSourceView($("source").value);
  showEditor(false);

  for (const a of data.assembly) {
    addRow($("asm"), a.address,
      `${hex(a.address)}  ${a.text}   [line ${a.source_line ?? "none"}]`);
  }
  for (const i of data.instructions) {
    const label = i.decode_status === "supported"
      ? `${i.mnemonic} (${i.format}-type)`
      : `${i.decode_status} instruction`;
    addRow($("mc"), i.address, `${hex(i.address)}  ${i.hex}\n${i.binary}\n${label}\n`);
  }
}

$("compile").addEventListener("click", compile);
$("edit").addEventListener("click", () => {
  selected = hover = null;
  applyHighlight();
  showEditor(true);
});