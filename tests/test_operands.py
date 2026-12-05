import os
import re
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
from compiler import compile_source
from test_pipeline import PROGRAMS

# Extra programs so shifts, sub, logic ops, byte/halfword loads and lui appear.
EXTRA = {
    "alu": (
        "int main(void) {\n"
        "    volatile int a = 12, b = 5;\n"
        "    int c = (a - b) & (a | b);\n"
        "    c ^= a << 2;\n"
        "    c += b >> 1;\n"
        "    return c < a;\n"
        "}\n"
    ),
    "unsigned": (
        "int main(void) {\n"
        "    volatile unsigned a = 9, b = 4;\n"
        "    unsigned c = a >> b;\n"
        "    if (a < b) { return 1; }\n"
        "    return c;\n"
        "}\n"
    ),
    "bytes": (
        "int main(void) {\n"
        "    volatile char c = 3;\n"
        "    volatile short s = 4;\n"
        "    volatile unsigned char u = 200;\n"
        "    return c + s + u;\n"
        "}\n"
    ),
    "global": (
        "int g[8];\n"
        "int main(void) {\n"
        "    g[3] = 5;\n"
        "    return g[3];\n"
        "}\n"
    ),
}
ALL = {**PROGRAMS, **EXTRA}

REG = {name: i for i, name in enumerate(
    "zero ra sp gp tp t0 t1 t2 s0 s1 a0 a1 a2 a3 a4 a5 a6 a7 "
    "s2 s3 s4 s5 s6 s7 s8 s9 s10 s11 t3 t4 t5 t6".split())}
REG["fp"] = 8

MEM_FORM = {"lb", "lh", "lw", "lbu", "lhu", "jalr"}   # rd, imm(rs1)

def _mem(operand):
    imm, rs1 = re.fullmatch(r"(-?\w+)\((\w+)\)", operand).groups()
    return int(imm, 0), REG[rs1]

def reference_operands(fmt, mnemonic, text, address):
    """Parse objdump's operand text into {rd, rs1, rs2, imm} (numbers)."""
    ops = text.split(None, 1)[1] if " " in text else ""
    ops = re.sub(r"\s*#.*$", "", ops)               # drop "# 10060 <main+0x60>"
    ops = re.sub(r"\s*<.*>$", "", ops)              # drop a trailing "<main+0x10>"
    p = [x.strip() for x in ops.split(",")]
    if fmt == "R":
        return {"rd": REG[p[0]], "rs1": REG[p[1]], "rs2": REG[p[2]]}
    if fmt == "I" and mnemonic in MEM_FORM:
        imm, rs1 = _mem(p[1])
        return {"rd": REG[p[0]], "rs1": rs1, "imm": imm}
    if fmt == "I":
        return {"rd": REG[p[0]], "rs1": REG[p[1]], "imm": int(p[2], 0)}
    if fmt == "S":
        imm, rs1 = _mem(p[1])
        return {"rs2": REG[p[0]], "rs1": rs1, "imm": imm}
    if fmt == "B":                                   # objdump prints the target
        return {"rs1": REG[p[0]], "rs2": REG[p[1]],
                "imm": int(p[2], 16) - address}
    if fmt == "U":
        return {"rd": REG[p[0]], "imm": int(p[1], 0)}
    if fmt == "J":
        if len(p) == 1:                              # "jal target" means rd = ra
            return {"rd": 1, "imm": int(p[0], 16) - address}
        return {"rd": REG[p[0]], "imm": int(p[1], 16) - address}
    raise ValueError(f"unknown format {fmt!r} for {text!r}")

def decoded_operands(ins):
    out = {k: int(ins["fields"][k], 2)
           for k in ("rd", "rs1", "rs2") if k in ins["fields"]}
    if ins["immediate_value"] is not None:
        out["imm"] = ins["immediate_value"]
    return out

class TestOperands(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = []
        for name, src in ALL.items():
            for opt in ("O0", "O2"):
                r = compile_source(src, opt)
                assert r["success"], (name, opt, r.get("diagnostics"))
                for asm, ins in zip(r["assembly"], r["instructions"]):
                    cls.rows.append((name, opt, asm, ins))

    def test_operands_match_objdump(self):
        for name, opt, asm, ins in self.rows:
            with self.subTest(program=name, opt=opt, text=asm["text"]):
                self.assertEqual(ins["decode_status"], "supported")
                expected = reference_operands(
                    ins["format"], ins["mnemonic"], asm["text"], ins["address"])
                self.assertEqual(decoded_operands(ins), expected)

    def test_all_formats_covered(self):
        seen = {ins["format"] for _, _, _, ins in self.rows}
        self.assertEqual(seen, {"R", "I", "S", "B", "U", "J"})

    def test_negative_offsets_covered(self):
        negative = [ins for _, _, _, ins in self.rows
                    if ins["format"] in ("B", "J") and ins["immediate_value"] < 0]
        self.assertTrue(negative, "no backward branch or jump was exercised")

if __name__ == "__main__":
    unittest.main()