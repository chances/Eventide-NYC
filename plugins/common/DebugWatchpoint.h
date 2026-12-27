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

inline uintptr_t ParseHexOrDec(const char *s) {
  if (!s || s[0] == '\0') return 0;
  return static_cast<uintptr_t>(std::strtoul(s, nullptr, 0));
}

// Arms a single DR0 hardware write watchpoint per process (coordinated via env var,
// avoiding kernel mapping calls under the loader lock).
inline void InstallWatchpoint(HMODULE hModule, uintptr_t defaultAddr = 0,
                              uint32_t defaultSize = 4,
                              uint32_t defaultMaxValid = 0) {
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
