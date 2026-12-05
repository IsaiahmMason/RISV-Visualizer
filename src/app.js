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

// ---- encoding field breakdown ----

// [field, high bit, low bit] for each format, left to right (bit 31 first).
const LAYOUT = {
  R: [["funct7", 31, 25], ["rs2", 24, 20], ["rs1", 19, 15],
  ["funct3", 14, 12], ["rd", 11, 7], ["opcode", 6, 0]],
  I: [["imm", 31, 20], ["rs1", 19, 15], ["funct3", 14, 12],
  ["rd", 11, 7], ["opcode", 6, 0]],
  S: [["imm", 31, 25], ["rs2", 24, 20], ["rs1", 19, 15],
  ["funct3", 14, 12], ["imm", 11, 7], ["opcode", 6, 0]],
  B: [["imm", 31, 25], ["rs2", 24, 20], ["rs1", 19, 15],
  ["funct3", 14, 12], ["imm", 11, 7], ["opcode", 6, 0]],
  U: [["imm", 31, 12], ["rd", 11, 7], ["opcode", 6, 0]],
  J: [["imm", 31, 12], ["rd", 11, 7], ["opcode", 6, 0]],
};
const FIELD_ORDER = ["opcode", "rd", "funct3", "rs1", "rs2", "funct7", "immediate"];

function span(cls, text, title) {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = text;
  if (title) s.title = title;
  return s;
}

function addMachineRow(parent, ins) {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.addr = ins.address;

  const head = document.createElement("div");
  head.textContent = `${hex(ins.address)}  ${ins.hex}`;

  // 32 bits, one colored span per field
  const bits = document.createElement("div");
  bits.className = "bits";
  const segs = ins.format ? LAYOUT[ins.format]
    : [["none", 31, 7], ["opcode", 6, 0]];  // unknown: opcode only
  for (const [name, hi, lo] of segs) {
    bits.appendChild(span("f-" + name, ins.binary.slice(31 - hi, 32 - lo),
      `${name} (bits ${hi}-${lo})`));
  }

  row.append(head, bits);
  parent.appendChild(row);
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
  for (const i of data.instructions) addMachineRow($("mc"), i);
}

$("compile").addEventListener("click", compile);
$("edit").addEventListener("click", () => {
  selected = hover = null;
  applyHighlight();
  showEditor(true);
});

// ---- examples (loaded from examples.json) ----
let exampleList = [];

async function loadExamples() {
  try {
    exampleList = await (await fetch("examples.json")).json();
  } catch (e) {
    return;                         // dropdown just stays empty
  }
  exampleList.forEach((ex, i) => {
    const option = document.createElement("option");
    option.value = i;
    option.textContent = ex.name;
    $("example").appendChild(option);
  });
}

$("example").addEventListener("change", () => {
  const box = $("exercise");
  if ($("example").value === "") {
    box.hidden = true;
    return;
  }
  const ex = exampleList[Number($("example").value)];
  $("source").value = ex.source.join("\n") + "\n";
  $("opt").value = ex.opt;
  box.textContent = "Exercise: " + ex.exercise;   // text, not HTML
  box.hidden = false;
  compile();
});

loadExamples();