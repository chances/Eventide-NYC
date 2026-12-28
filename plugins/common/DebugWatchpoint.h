#pragma once

#if defined(EVENTIDE_DEBUG) && EVENTIDE_DEBUG

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <windows.h>

namespace EventideDebug {

struct WatchpointState {
  uintptr_t address;
  uint32_t size;     // 1, 2, or 4
  uint32_t maxValid; // log writes where value > maxValid
  char logPath[MAX_PATH];
};

inline WatchpointState &LocalState() {
  static WatchpointState s_state = {};
  return s_state;
}

inline void WriteWatchLog(const char *logPath, const char *fmt, ...) {
  if (!logPath || logPath[0] == '\0') return;
  FILE *f = nullptr;
  if (fopen_s(&f, logPath, "a") != 0 || !f) return;
  va_list ap;
  va_start(ap, fmt);
  std::vfprintf(f, fmt, ap);
  va_end(ap);
  std::fputc('\n', f);
  std::fclose(f);
}

inline LONG CALLBACK WatchpointHandler(EXCEPTION_POINTERS *ep) {
  if (!ep || !ep->ExceptionRecord || !ep->ContextRecord) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  if (ep->ExceptionRecord->ExceptionCode != EXCEPTION_SINGLE_STEP ||
      !(ep->ContextRecord->Dr6 & 0x1)) {
    return EXCEPTION_CONTINUE_SEARCH;
  }

  const WatchpointState &st = LocalState();
  ep->ContextRecord->Dr6 &= ~0x1u;
  if (st.address == 0) {
    return EXCEPTION_CONTINUE_EXECUTION;
  }

  uint32_t val = 0;
  if (st.size == 1) {
    val = *reinterpret_cast<const uint8_t *>(st.address);
  } else if (st.size == 2) {
    val = *reinterpret_cast<const uint16_t *>(st.address);
  } else {
    val = *reinterpret_cast<const uint32_t *>(st.address);
  }

  if (val > st.maxValid) {
    HMODULE mod = nullptr;
    char modName[MAX_PATH] = "unknown";
    uintptr_t modBase = 0;
    if (GetModuleHandleExA(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            reinterpret_cast<LPCSTR>(ep->ContextRecord->Eip), &mod) &&
        mod) {
      GetModuleFileNameA(mod, modName, sizeof(modName));
      modBase = reinterpret_cast<uintptr_t>(mod);
    }
    WriteWatchLog(
        st.logPath,
        "WATCHPOINT HIT on 0x%08X (size=%u): val=0x%08X (%u) eip=0x%08X (%s+0x%X) "
        "eax=%08X ebx=%08X ecx=%08X edx=%08X esi=%08X edi=%08X ebp=%08X esp=%08X",
        static_cast<unsigned>(st.address), static_cast<unsigned>(st.size),
        val, val, static_cast<unsigned>(ep->ContextRecord->Eip), modName,
        static_cast<unsigned>(ep->ContextRecord->Eip - modBase),
        static_cast<unsigned>(ep->ContextRecord->Eax),
        static_cast<unsigned>(ep->ContextRecord->Ebx),
        static_cast<unsigned>(ep->ContextRecord->Ecx),
        static_cast<unsigned>(ep->ContextRecord->Edx),
        static_cast<unsigned>(ep->ContextRecord->Esi),
        static_cast<unsigned>(ep->ContextRecord->Edi),
        static_cast<unsigned>(ep->ContextRecord->Ebp),
        static_cast<unsigned>(ep->ContextRecord->Esp));
    const auto *sp = reinterpret_cast<const uint32_t *>(ep->ContextRecord->Esp);
    for (int i = 0; i < 40; i += 4) {
      WriteWatchLog(st.logPath, "  sp+%02X: %08X %08X %08X %08X", i * 4,
                    sp[i], sp[i + 1], sp[i + 2], sp[i + 3]);
    }
  }
  return EXCEPTION_CONTINUE_EXECUTION;
}

// NaN introspection (GTA III 1.0). Entity: matrix +0x04 (position +0x34), model
// index int16 +0x5C, move speed +0x78, turn speed +0x84. CModelInfo pointers at
// 0x83D408 (name +0x04, col model +0x1C).
static const uintptr_t MODEL_INFO_PTRS = 0x0083D408;
static const int MODEL_INFO_COUNT = 5500;

inline void GameLogPath(char *path, size_t size, const char *name) {
  path[0] = '\0';
  if (GetModuleFileNameA(nullptr, path, static_cast<DWORD>(size)) > 0) {
    char *slash = std::strrchr(path, '\\');
    if (slash) slash[1] = '\0';
  }
  strncat_s(path, size, name, _TRUNCATE);
}

inline bool Readable(const void *p, unsigned n) {
  return reinterpret_cast<uintptr_t>(p) >= 0x10000 && !IsBadReadPtr(p, n);
}

inline bool Finite(const void *p, unsigned count) {
  const auto *v = static_cast<const uint32_t *>(p);
  for (unsigned i = 0; i < count; i++) {
    if ((v[i] & 0x7F800000u) == 0x7F800000u) return false;
  }
  return true;
}

// right/up/at/pos rows of a CMatrix.
inline bool MatrixFinite(const void *m) {
  const auto *b = static_cast<const uint8_t *>(m);
  return Finite(b, 3) && Finite(b + 0x10, 3) && Finite(b + 0x20, 3) &&
         Finite(b + 0x30, 3);
}

inline const char *ModelName(int id) {
  if (id < 0 || id >= MODEL_INFO_COUNT) return nullptr;
  const auto *mi = reinterpret_cast<const char *const *>(MODEL_INFO_PTRS)[id];
  if (!Readable(mi, 0x20) || mi[4] < 0x20 || mi[4] > 0x7E) return nullptr;
  return mi + 4;
}

inline int ModelOfColModel(const void *col) {
  for (int id = 0; id < MODEL_INFO_COUNT; id++) {
    const auto *mi = reinterpret_cast<const uint8_t *const *>(MODEL_INFO_PTRS)[id];
    if (Readable(mi, 0x20) &&
        *reinterpret_cast<const void *const *>(mi + 0x1C) == col) {
      return id;
    }
  }
  return -1;
}

inline void DumpMatrix(FILE *f, const char *label, const void *m) {
  const auto *v = static_cast<const float *>(m);
  std::fprintf(f,
               "  %s right=(%g %g %g) up=(%g %g %g) at=(%g %g %g) pos=(%g %g %g)\n",
               label, v[0], v[1], v[2], v[4], v[5], v[6], v[8], v[9], v[10],
               v[12], v[13], v[14]);
}

// Prints p as an entity when it looks like one, with speeds (meaningful for
// physicals) and any entity pointers found in its collision bookkeeping.
inline bool DumpEntity(FILE *f, const char *label, uintptr_t p,
                       bool follow = true) {
  const auto *e = reinterpret_cast<const uint8_t *>(p);
  if ((p & 3) || !Readable(e, 0x128)) return false;
  const uintptr_t vtbl = *reinterpret_cast<const uintptr_t *>(e);
  if (vtbl < 0x005F0000 || vtbl >= 0x00620000) return false;
  const int id = *reinterpret_cast<const int16_t *>(e + 0x5C);
  const char *name = ModelName(id);
  if (!name) return false;
  std::fprintf(f, "ENTITY %s=%08X vtbl=%08X model=%d (%.20s) flags=%08X\n", label,
               static_cast<unsigned>(p), static_cast<unsigned>(vtbl), id, name,
               *reinterpret_cast<const uint32_t *>(e + 0x50));
  DumpMatrix(f, "matrix", e + 4);
  const auto *move = reinterpret_cast<const float *>(e + 0x78);
  const auto *turn = reinterpret_cast<const float *>(e + 0x84);
  std::fprintf(f, "  moveSpeed=(%g %g %g) turnSpeed=(%g %g %g)\n", move[0],
               move[1], move[2], turn[0], turn[1], turn[2]);
  if (!follow) return true;
  for (unsigned off = 0x90; off < 0x128; off += 4) {
    const uintptr_t q = *reinterpret_cast<const uint32_t *>(e + off);
    if (q == p) continue;
    char sub[32];
    std::snprintf(sub, sizeof(sub), "%s+0x%X", label, off);
    DumpEntity(f, sub, q, false);
  }
  return true;
}

inline void DumpColSide(FILE *f, const char *label, const void *mat,
                        const void *col) {
  const int id = ModelOfColModel(col);
  const char *name = ModelName(id);
  std::fprintf(f, "  %s col=%p model=%d (%.20s)\n", label, col, id,
               name ? name : "?");
  DumpMatrix(f, label, mat);
}

inline FILE *OpenTripwireLog() {
  static volatile LONG hits = 0;
  if (InterlockedIncrement(&hits) > 24) return nullptr;
  char path[MAX_PATH] = {};
  GameLogPath(path, sizeof(path), "NanTripwire.log");
  FILE *f = nullptr;
  if (fopen_s(&f, path, "a") != 0) return nullptr;
  if (f) std::fprintf(f, "--- tick=%lu ---\n", GetTickCount());
  return f;
}

// Call after CCollision::ProcessColModels. CColPoint is 40 bytes: point +0x00,
// normal +0x10, surfaces +0x20, depth +0x24.
inline void CheckColModels(const void *matA, const void *colA, const void *matB,
                           const void *colB, const void *spheres, int numSpheres,
                           const void *lines, const float *lineDists,
                           int numLines) {
  const char *what = nullptr;
  const uint8_t *point = nullptr;
  int index = -1;
  if (!MatrixFinite(matA)) {
    what = "matrixA already non-finite";
  } else if (!MatrixFinite(matB)) {
    what = "matrixB already non-finite";
  }
  for (int i = 0; !what && spheres && i < numSpheres; i++) {
    const auto *p = static_cast<const uint8_t *>(spheres) + i * 40;
    if (!Finite(p, 3) || !Finite(p + 0x10, 3) || !Finite(p + 0x24, 1)) {
      what = "non-finite sphere colpoint";
      point = p;
      index = i;
    }
  }
  for (int i = 0; !what && lines && lineDists && i < numLines; i++) {
    const auto *p = static_cast<const uint8_t *>(lines) + i * 40;
    if (!Finite(lineDists + i, 1) ||
        (lineDists[i] < 1.0f && (!Finite(p, 3) || !Finite(p + 0x10, 3)))) {
      what = "non-finite line colpoint";
      point = p;
      index = i;
    }
  }
  if (!what) return;
  FILE *f = OpenTripwireLog();
  if (!f) return;
  std::fprintf(f, "ProcessColModels: %s (index=%d spheres=%d)\n", what, index,
               numSpheres);
  if (point) {
    const auto *v = reinterpret_cast<const float *>(point);
    std::fprintf(f,
                 "  point=(%g %g %g) normal=(%g %g %g) surf=%02X/%02X/%02X/%02X "
                 "depth=%g\n",
                 v[0], v[1], v[2], v[4], v[5], v[6], point[0x20], point[0x21],
                 point[0x22], point[0x23], v[9]);
  }
  DumpColSide(f, "A", matA, colA);
  DumpColSide(f, "B", matB, colB);
  std::fclose(f);
}

// DR0 watch on one float that logs only writes leaving it NaN/infinite, so the
// log's EIP names the instruction (just before it) that produced the bad value.
inline uintptr_t &NanWatchAddress() {
  static uintptr_t s_address = 0;
  return s_address;
}

static const DWORD ARM_DR0_EXCEPTION = 0xE0E17001;

inline LONG CALLBACK NanWatchHandler(EXCEPTION_POINTERS *ep) {
  if (!ep || !ep->ExceptionRecord || !ep->ContextRecord) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  CONTEXT *c = ep->ContextRecord;
  // Debug registers are set through the exception context, which is reliable for
  // the running thread.
  if (ep->ExceptionRecord->ExceptionCode == ARM_DR0_EXCEPTION) {
    c->ContextFlags |= CONTEXT_DEBUG_REGISTERS;
    c->Dr0 = static_cast<DWORD>(NanWatchAddress());
    c->Dr7 = (c->Dr7 & ~0x000F0003u) | 0x000D0001u;  // write, 4 bytes, local
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  if (ep->ExceptionRecord->ExceptionCode != EXCEPTION_SINGLE_STEP ||
      !(c->Dr6 & 0x1) || !NanWatchAddress()) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  c->Dr6 &= ~0x1u;
  if (Finite(reinterpret_cast<const void *>(NanWatchAddress()), 1)) {
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  static volatile LONG hits = 0;
  if (InterlockedIncrement(&hits) > 4) return EXCEPTION_CONTINUE_EXECUTION;
  char path[MAX_PATH] = {};
  GameLogPath(path, sizeof(path), "NanTripwire.log");
  FILE *f = nullptr;
  if (fopen_s(&f, path, "a") != 0 || !f) return EXCEPTION_CONTINUE_EXECUTION;
  std::fprintf(f,
               "NAN WRITE at %08X: eip=%08X eax=%08X ebx=%08X ecx=%08X edx=%08X "
               "esi=%08X edi=%08X ebp=%08X esp=%08X\n",
               static_cast<unsigned>(NanWatchAddress()), (unsigned)c->Eip,
               (unsigned)c->Eax, (unsigned)c->Ebx, (unsigned)c->Ecx,
               (unsigned)c->Edx, (unsigned)c->Esi, (unsigned)c->Edi,
               (unsigned)c->Ebp, (unsigned)c->Esp);
  if (Readable(reinterpret_cast<const void *>(c->Esp), 512)) {
    const auto *sp = reinterpret_cast<const uint32_t *>(c->Esp);
    for (int i = 0; i < 128; i += 8) {
      std::fprintf(f, "sp+%03X: %08X %08X %08X %08X %08X %08X %08X %08X\n", i * 4,
                   sp[i], sp[i + 1], sp[i + 2], sp[i + 3], sp[i + 4], sp[i + 5],
                   sp[i + 6], sp[i + 7]);
    }
  }
  std::fclose(f);
  return EXCEPTION_CONTINUE_EXECUTION;
}

inline void WatchForNan(const void *address) {
  const auto a = reinterpret_cast<uintptr_t>(address);
  if (NanWatchAddress() == a) return;
  static bool s_registered = false;
  if (!s_registered) {
    s_registered = true;
    AddVectoredExceptionHandler(1, NanWatchHandler);
  }
  NanWatchAddress() = a;
  RaiseException(ARM_DR0_EXCEPTION, 0, 0, nullptr);
}

// CAutomobile as it was before the ProcessControl call that broke it.
inline void WriteSnapshot(const void *bytes, size_t size) {
  char path[MAX_PATH] = {};
  GameLogPath(path, sizeof(path), "NanSnapshot.bin");
  FILE *f = nullptr;
  if (fopen_s(&f, path, "wb") != 0 || !f) return;
  std::fwrite(bytes, 1, size, f);
  std::fclose(f);
}

// Call before and after a physical's ProcessControl; logs the first bad check per
// entity, with the last finite state seen for it.
inline void CheckPhysical(const void *entity, const char *stage) {
  struct Last {
    const void *entity;
    float pos[3], move[3], turn[3];
    bool reported;
  };
  static Last s_last[512] = {};
  const auto *e = static_cast<const uint8_t *>(entity);
  Last &l = s_last[(reinterpret_cast<uintptr_t>(entity) >> 4) % 512];
  if (l.entity != entity) {
    l = {};
    l.entity = entity;
  }
  // Mavericks (model 152): watch moveSpeed and keep the pre-call object.
  static uint8_t s_maverick[0x5A8];
  const bool maverick = *reinterpret_cast<const int16_t *>(e + 0x5C) == 152;
  if (MatrixFinite(e + 4) && Finite(e + 0x78, 3) && Finite(e + 0x84, 3)) {
    if (maverick) {
      WatchForNan(e + 0x78);
      std::memcpy(s_maverick, e, sizeof(s_maverick));
    }
    std::memcpy(l.pos, e + 0x34, sizeof(l.pos));
    std::memcpy(l.move, e + 0x78, sizeof(l.move));
    std::memcpy(l.turn, e + 0x84, sizeof(l.turn));
    return;
  }
  if (l.reported) return;
  l.reported = true;
  if (maverick) WriteSnapshot(s_maverick, sizeof(s_maverick));
  FILE *f = OpenTripwireLog();
  if (!f) return;
  std::fprintf(f, "Non-finite physical %s\n", stage);
  std::fprintf(f, "  last finite pos=(%g %g %g) move=(%g %g %g) turn=(%g %g %g)\n",
               l.pos[0], l.pos[1], l.pos[2], l.move[0], l.move[1], l.move[2],
               l.turn[0], l.turn[1], l.turn[2]);
  if (!DumpEntity(f, "self", reinterpret_cast<uintptr_t>(entity))) {
    std::fprintf(f, "  entity=%p (unrecognised)\n", entity);
  }
  std::fclose(f);
}

// Logs registers, entities, code bytes, stack and pointed-to memory for access
// violations inside the game image (first chance, before the process dies) into
// CrashLog.log.
inline void DumpMem(FILE *f, const char *label, uintptr_t p, unsigned n) {
  if (p < 0x10000 || IsBadReadPtr(reinterpret_cast<const void *>(p), n)) {
    std::fprintf(f, "%s=%08X <unreadable>\n", label, static_cast<unsigned>(p));
    return;
  }
  std::fprintf(f, "%s=%08X:", label, static_cast<unsigned>(p));
  const auto *b = reinterpret_cast<const uint8_t *>(p);
  for (unsigned i = 0; i < n; i++) {
    if (i % 16 == 0) std::fprintf(f, "\n  +%02X:", i);
    std::fprintf(f, " %02X", b[i]);
  }
  std::fprintf(f, "\n  floats:");
  const auto *fl = reinterpret_cast<const float *>(p);
  for (unsigned i = 0; i < n / 4 && i < 16; i++) std::fprintf(f, " %g", fl[i]);
  std::fprintf(f, "\n");
}

inline LONG CALLBACK CrashHandler(EXCEPTION_POINTERS *ep) {
  if (!ep || !ep->ExceptionRecord || !ep->ContextRecord ||
      ep->ExceptionRecord->ExceptionCode != EXCEPTION_ACCESS_VIOLATION ||
      ep->ContextRecord->Eip < 0x00401000 ||
      ep->ContextRecord->Eip >= 0x00600000) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  static volatile LONG hits = 0;
  if (InterlockedIncrement(&hits) > 4) return EXCEPTION_CONTINUE_SEARCH;
  char path[MAX_PATH] = {};
  GameLogPath(path, sizeof(path), "CrashLog.log");
  FILE *f = nullptr;
  if (fopen_s(&f, path, "a") != 0 || !f) return EXCEPTION_CONTINUE_SEARCH;
  const CONTEXT *c = ep->ContextRecord;
  std::fprintf(f, "AV at EIP=%08X addr=%08X write=%u\n", (unsigned)c->Eip,
               (unsigned)ep->ExceptionRecord->ExceptionInformation[1],
               (unsigned)ep->ExceptionRecord->ExceptionInformation[0]);
  std::fprintf(f, "EAX=%08X EBX=%08X ECX=%08X EDX=%08X ESI=%08X EDI=%08X EBP=%08X ESP=%08X\n",
               (unsigned)c->Eax, (unsigned)c->Ebx, (unsigned)c->Ecx, (unsigned)c->Edx,
               (unsigned)c->Esi, (unsigned)c->Edi, (unsigned)c->Ebp, (unsigned)c->Esp);
  const DWORD regs[] = {c->Eax, c->Ebx, c->Ecx, c->Edx, c->Esi, c->Edi, c->Ebp};
  const char *regNames[] = {"EAX", "EBX", "ECX", "EDX", "ESI", "EDI", "EBP"};
  for (int i = 0; i < 7; i++) DumpEntity(f, regNames[i], regs[i]);
  if (Readable(reinterpret_cast<const void *>(c->Esp), 512)) {
    const auto *stack = reinterpret_cast<const uint32_t *>(c->Esp);
    for (int i = 0; i < 128; i++) {
      char label[16];
      std::snprintf(label, sizeof(label), "sp+%X", i * 4);
      DumpEntity(f, label, stack[i], false);
    }
  }
  std::fflush(f);
  DumpMem(f, "code(EIP-32)", c->Eip - 32, 64);
  DumpMem(f, "EAX", c->Eax, 64);
  DumpMem(f, "EBX", c->Ebx, 64);
  DumpMem(f, "ECX", c->Ecx, 64);
  DumpMem(f, "EDX", c->Edx, 64);
  DumpMem(f, "ESI", c->Esi, 64);
  DumpMem(f, "EDI", c->Edi, 64);
  DumpMem(f, "EBP", c->Ebp, 64);
  if (!IsBadReadPtr(reinterpret_cast<const void *>(c->Esp), 256)) {
    const auto *sp = reinterpret_cast<const uint32_t *>(c->Esp);
    for (int i = 0; i < 64; i += 4) {
      std::fprintf(f, "sp+%02X: %08X %08X %08X %08X\n", i * 4, sp[i], sp[i + 1],
                   sp[i + 2], sp[i + 3]);
    }
  }
  std::fclose(f);
  return EXCEPTION_CONTINUE_SEARCH;
}

inline uintptr_t ParseHexOrDec(const char *s) {
  if (!s || s[0] == '\0') return 0;
  return static_cast<uintptr_t>(std::strtoul(s, nullptr, 0));
}

// Arms a single DR0 hardware write watchpoint per process (coordinated via env var,
// avoiding kernel mapping calls under the loader lock).
inline void InstallWatchpoint(HMODULE hModule, uintptr_t defaultAddr = 0,
                              uint32_t defaultSize = 4,
                              uint32_t defaultMaxValid = 0) {
  char crashArmed[8] = {};
  if (GetEnvironmentVariableA("EVENTIDE_CRASHLOG_ARMED", crashArmed,
                              sizeof(crashArmed)) == 0) {
    SetEnvironmentVariableA("EVENTIDE_CRASHLOG_ARMED", "1");
    AddVectoredExceptionHandler(1, CrashHandler);
  }
  char armed[8] = {};
  if (GetEnvironmentVariableA("EVENTIDE_DR0_ARMED", armed, sizeof(armed)) > 0) {
    return;
  }

  char gameDir[MAX_PATH] = {};
  if (GetModuleFileNameA(nullptr, gameDir, sizeof(gameDir)) > 0) {
    char *slash = std::strrchr(gameDir, '\\');
    if (!slash) slash = std::strrchr(gameDir, '/');
    if (slash) slash[1] = '\0';
  }
  char modDir[MAX_PATH] = {};
  if (GetModuleFileNameA(hModule, modDir, sizeof(modDir)) > 0) {
    char *slash = std::strrchr(modDir, '\\');
    if (!slash) slash = std::strrchr(modDir, '/');
    if (slash) slash[1] = '\0';
  }

  char iniPath[MAX_PATH] = {};
  const char *resolvedIni = nullptr;
  std::snprintf(iniPath, sizeof(iniPath), "%sDebugWatchpoint.ini", gameDir);
  if (GetFileAttributesA(iniPath) != INVALID_FILE_ATTRIBUTES) {
    resolvedIni = iniPath;
  } else if (modDir[0]) {
    std::snprintf(iniPath, sizeof(iniPath), "%sDebugWatchpoint.ini", modDir);
    if (GetFileAttributesA(iniPath) != INVALID_FILE_ATTRIBUTES) {
      resolvedIni = iniPath;
    }
  }

  uintptr_t addr = defaultAddr;
  uint32_t size = defaultSize;
  uint32_t maxValid = defaultMaxValid;
  if (resolvedIni) {
    char buf[64] = {};
    GetPrivateProfileStringA("Watchpoint", "Address", "", buf, sizeof(buf),
                             resolvedIni);
    if (buf[0] != '\0') addr = ParseHexOrDec(buf);
    size = static_cast<uint32_t>(
        GetPrivateProfileIntA("Watchpoint", "Size", static_cast<int>(size), resolvedIni));
    GetPrivateProfileStringA("Watchpoint", "MaxValid", "", buf, sizeof(buf),
                             resolvedIni);
    if (buf[0] != '\0') maxValid = static_cast<uint32_t>(ParseHexOrDec(buf));
  }

  if (addr == 0) return;
  if (size != 1 && size != 2 && size != 4) size = 4;

  SetEnvironmentVariableA("EVENTIDE_DR0_ARMED", "1");

  WatchpointState &st = LocalState();
  st.address = addr;
  st.size = size;
  st.maxValid = maxValid;
  std::snprintf(st.logPath, sizeof(st.logPath), "%sDebugWatchpoint.log",
                gameDir[0] ? gameDir : modDir);

  FILE *f = nullptr;
  if (fopen_s(&f, st.logPath, "w") == 0 && f) std::fclose(f);

  AddVectoredExceptionHandler(1, WatchpointHandler);
  CONTEXT ctx = {};
  ctx.ContextFlags = CONTEXT_DEBUG_REGISTERS;
  HANDLE th = GetCurrentThread();
  if (GetThreadContext(th, &ctx)) {
    const uint32_t lenBits = (size == 1) ? 0u : (size == 2) ? 1u : 3u;
    ctx.Dr0 = addr;
    ctx.Dr7 = (ctx.Dr7 & ~0x000F0003u) | 0x00010001u | (lenBits << 18);
    SetThreadContext(th, &ctx);
    WriteWatchLog(st.logPath,
                  "DR0 armed on 0x%08X (size=%u, maxValid=0x%X, ini=%s)",
                  static_cast<unsigned>(addr), static_cast<unsigned>(size),
                  maxValid, resolvedIni ? resolvedIni : "<default>");
  } else {
    WriteWatchLog(st.logPath, "ERROR: GetThreadContext failed (%lu)",
                  GetLastError());
  }
}

} // namespace EventideDebug

#else

namespace EventideDebug {
inline void InstallWatchpoint(void *, unsigned int = 0, unsigned int = 4,
                              unsigned int = 0) {}
} // namespace EventideDebug

#endif
