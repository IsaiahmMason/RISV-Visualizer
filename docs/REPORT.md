# C-to-RISC-V Three-Pane Visualizer
 
**Technical Report: Honors Contract, Fall 2026**
Isaiah Mason | Instructor: Christian Esteves | December 4, 2026

## 1. Introduction

Students in CSC411 often report the path from source C code to machine hard hard to visualize. A single line of C may become multiple instructions such as `int x = 2 + 3` becoming both an `addi` and an `sw` instruction.  Multiple lines of C may get removed due to optimization, such as removing duplicate `(x - y)` terms with common subexpression elimination. Those instructions then get even more abstracted by being turned into 32-bit words, with the way the bits get interpreted changing depending on certain bits within the word. This project is a web-based tool that makes that path more visible.

The user edits a C program, compiles it for RV32I (the 32-bit integer RISC-V instruction set), and sees three linked panes: C source code, assembly instructions, and machine code. Hovering or clicking a line in any pane highlights the related entries in the other two, and each word is drawn with its encoding fields (opcode, rd, func3, rs1, rs2, funct7, and immediate) in distinct colors. Five bundled example programs with exercises are included; these exercises cover arithmetic, conditionals, loops, function calls, and arrays at both `-O0` and `-O2` optimization levels. This tool does not execute programs, it visualizes compilation. 

## 2. Architecture

The system has four parts, each with one responsibility and no knowledge of the others' internals.
 
| Component | Implementation | Responsibility |
|---|---|---|
| Frontend | HTML, CSS, JavaScript (`src/`) | Editing, rendering the three panes, shared selection and highlighting, color-coded bits |
| Backend | Python 3.10, Flask (`backend/server.py`) | `POST /api/compile`, request validation, error categories, concurrency limit |
| Compile module | `backend/compiler.py` | Runs GCC and objdump in a temporary directory, parses output, attaches source lines |
| Decoder | `backend/decoder.py` | Turns a 32-bit word into its format, fields, and interpreted immediate |

Clicking _Compile_ on the webpage starts the following process:
 
1. The browser sends the source and the optimization level (`O0` or `O2`) as JSON.
2. The server validates the request and calls the compile module.
3. The compile module writes the source to a fresh temporary directory, runs the cross-compiler, and disassembles the resulting executable and linkable file (ELF).
4. Each instruction word is passed to the decoder.
5. The module deletes the temporary directory and returns one structure containing the assembly list, the decoded instructions, and any diagnostics (such as linker error, or syntax error).
6. The browser builds the panes from that data.

**Deviation from the design document.** The design document proposed a C backend using Mongoose and cJSON. The implementation uses Python and Flask instead, keeping the same behavior, API, security rules, and the GCC and Binutils toolchain. Python was used so the pipeline could be built and tested quickly, and the interface between the layers is unchanged, so the design's structure is still effectively the same.

## 3. Compilation Pipeline

The toolchain is GCC 10.2.0 and GNU Binutils 2.35.1 (`riscv64-unknown-elf`). The compiler is ran with an argument list and not a shell string (to avoid command injection), using these options:

- `-march=rv32i -mabi=ilp32`: restrict output to the base integer instruction set architecture (ISA) with 32-bit ints and pointers
- `-g`: produce "debugging with attributed record formats" (DWARF) line information, the source of the C-to-instruction mapping
- `-O0` or `-O2`: the only two optimization levels accepted
- `-ffreestanding -nostdlib`: no operating system or C library is assumed
- `-mno-relax`: stops the linker from rewriting instructions after compilation
- `-Wl,-Ttext=0x10000 -Wl,-e,main`: gives the ELF a known load address and entry symbol, since we never run the program

The machine code comes directly from the compiled ELF file. After compiling, the backend runs objdump on it, which prints each instruction's address, its 32-bit machine word, and the C line it came from. The backend reads these values as they are and never converts assembly text back into machine code. It also passes the `-M no-aliases` option so objdump shows the real instruction (`addi a5,zero,5`) instead of a shorthand (`li a5,5`), which keeps the assembly pane consistent with what the decoder reports.

Each compilation uses a minimal environment variable set, a 10-second timeout enforced by killing the whole process group, a 16 KB source limit, and a capped output size. A failed compile returns `success: false` with GCC's messages, with temporary directory paths removed.

## 4. The RISC-V Decoder

The decoder is created and left independent of GCC and objdump. The only information that the decoder recieves is the 32-bit word. It reads the lowest seven bits (the opcode), and determines which type of instruction the word is. From there, it slices the word where required (depending on the type of instruction) and stores the slices in variables named after their corresponding fields. The decoder then returns the fields that exist for the given instruction, meaning if an instruction ahs no rs2, rs2 will not be returned. Each return also carries with it a status report: supported, invalid, and unsupported.

## 5. Source Mapping and Highlighting

Line mapping comes from the debug information GCC stores in the ELF file when `-g` is used. The backend asks objdump to print this information alongside the disassembly, then attaches each line number to the instructions that follow it. Each instruction carries a one-based source line, or `null` when none is known.

The mapping is not one-to-one. In the default example, line 1 owns three setup instructions and line 4 owns four, including the return. At `-O2` the same program collapses to two instructions, and when a program's values are all constants the compiler folds the computation entirely. Because of that, the interface never assumes a line has instructions; clicking/hovering over a line with no mapped instructions shows a note instead of a highlight.

The frontend keeps one shared selection state with two parts, a persistent selection set by click and a temporary one set by hover. Hover takes visual priority while the pointer is over an element, and leaving restores the click selection, so hovering cannot erase a clicked selection. Clicking a C line highlights all its instructions in both other panes; clicking an assembly or machine-code entry highlights its counterpart and its C line. 

Compiler output is always inserted with `textContent`, so it cannot be interpreted as HTML.

## 6. Testing

The suite (24 tests, run with `make test`) is built around comparing the custom decoder to reference output.

| Test file | Tests | What it checks |
|---|---|---|
| `test_decoder.py` | 11 | Known machine words for each instruction type (R, I, S, B, U, J), checking name, registers, and immediate value, including negative immediates. |
| `test_operands.py` | 3 | Every decoded register and immediate matches `objdump`, across nine programs at `-O0` and `-O2`. |
| `test_pipeline.py` | 7 | The full compile pipeline: decoder and `objdump` agree on each instruction, `-O2` produces fewer instructions than `-O0`, compile errors show no server paths, and invalid requests are rejected
| `test_examples.py` | 3 | Each example has the required fields and compiles at both optimization level |

## 7. Limitations

1. **Requires Linux (or WSL).** The tool must be set up and run on Linux,
   including Windows Subsystem for Linux (WSL) on Windows. It depends on
   the RISC-V GCC and Binutils packages, installed with `apt`, and
   `make setup` and `make run` assume a Linux shell. It does not run
   natively on Windows.

2. **No multiply, divide, or modulo.** RV32I has no such instructions, so
   GCC emits calls to library helpers (such as `__mulsi3`) that
   `-nostdlib` removes, and linking fails.

3. **Line-level mapping only.** At `-O2`, line attribution can be coarse
   and/or surprising, and the tool does not explain which optimizations
   changed which instructions.

4. **Toolchain sensitivity.** Exact assembly differs between GCC versions,
   so the tests check instruction correctness rather than exact listings.

## 8. Lessons Learned

I honestly learned a lot through this project. Even if a majority of the programming was done through Claude, I was required to understand all of the choices and decisions made, and tweak 'bad' decisions to my liking. Starting with concepts that this project helped better solidify, we have the decoding of machine-words, and how the bits in those words map to certain instructions. This was gone over and tested multiple times in class, but this project truly required that I understand the concept. If you look at `decoder.py`, you can see the decoding process, and how using the last 7 bits, the opcode, and then to a lesser extent the funct3 and funct7 bits, lets you translate 32 1's and 0's into an assembly instruction. In addition, playing around with the two different optimization levels really helped me understand all the different types of optimization, such as constant subexpression elimination, constant folding, and function in-lining. Seeing it in practice and being able to play with it helped me understand it a lot better than reading examples off of a slideshow. As for concepts that were new to me, that I did not have any knowledge of before starting this program, we have the toolchain. I have used a compiler, but I had never known/seen that it is a pipeline of separate programs: GCC generates assembly, the assembler builds an object file, the linker assigns addresses and produces an ELF executable, and `objdump`
reads the result back. Related to this, I learned how ELF files are structured and why the load address and entry point must be set to get a predictable layout, and I learned about DWARF, the debug information that records which C line produced each instruction. Another new concept/new concepts were all of the different arguments, such as `march=rv32i -mabi=ilp32,` The project only worked as cleanly as it did because of the control these options gave me.