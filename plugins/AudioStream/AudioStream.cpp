#define WIN32_LEAN_AND_MEAN
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <windows.h>
#include "../common/DebugWatchpoint.h"

namespace {

// GTA III v1.0 addresses (confirmed in docs/memory_addresses.md & local gta3 v1.0.exe)
constexpr uintptr_t ADDR_SCRIPT_SPACE = 0x0074B248;
constexpr uintptr_t ADDR_PROCESS_ONE_CMD_CALL = 0x00439485; // call 0x439500 in CRunningScript::Process
constexpr uintptr_t ADDR_PROCESS_ONE_CMD = 0x00439500;      // CRunningScript::ProcessOneCommand
constexpr uintptr_t ADDR_DIG_DRIVER = 0x008F1A24;

// Miles Sound System (Mss32.dll) IAT slots in GTA III 1.0
constexpr uintptr_t IAT_AIL_OPEN_STREAM = 0x0061D5C8;
constexpr uintptr_t IAT_AIL_CLOSE_STREAM = 0x0061D5D0;
constexpr uintptr_t IAT_AIL_SET_STREAM_LOOP_COUNT = 0x0061D65C;
constexpr uintptr_t IAT_AIL_START_STREAM = 0x0061D664;
constexpr uintptr_t IAT_AIL_SET_STREAM_VOLUME = 0x0061D66C;

using ProcessOneCommandFn = uint8_t(__thiscall *)(void *script);
using AilOpenStreamFn = void *(__stdcall *)(void *dig, const char *filename, int32_t streamMem);
using AilCloseStreamFn = void(__stdcall *)(void *stream);
using AilStartStreamFn = void(__stdcall *)(void *stream);
using AilSetStreamLoopCountFn = void(__stdcall *)(void *stream, int32_t loopCount);
using AilSetStreamVolumeFn = void(__stdcall *)(void *stream, int32_t volume);

ProcessOneCommandFn g_origProcessOneCmd = nullptr;
void *g_activeStream = nullptr;
char g_logPath[MAX_PATH] = {};
char g_gameDir[MAX_PATH] = {};

void WriteLog(const char *fmt, ...) {
  if (g_logPath[0] == '\0') return;
  FILE *f = nullptr;
  if (fopen_s(&f, g_logPath, "a") != 0 || !f) return;
  va_list ap;
  va_start(ap, fmt);
  std::vfprintf(f, fmt, ap);
  va_end(ap);
  std::fputc('\n', f);
  std::fclose(f);
}

void InitPaths(HMODULE hModule) {
  if (GetModuleFileNameA(nullptr, g_gameDir, sizeof(g_gameDir)) > 0) {
    char *slash = std::strrchr(g_gameDir, '\\');
    if (!slash) slash = std::strrchr(g_gameDir, '/');
    if (slash) slash[1] = '\0';
  }
  char modDir[MAX_PATH] = {};
  if (GetModuleFileNameA(hModule, modDir, sizeof(modDir)) > 0) {
    char *slash = std::strrchr(modDir, '\\');
    if (!slash) slash = std::strrchr(modDir, '/');
    if (slash) {
      slash[1] = '\0';
      std::snprintf(g_logPath, sizeof(g_logPath), "%sAudioStream.log", modDir);
    }
  }
  if (g_logPath[0] == '\0') {
    std::snprintf(g_logPath, sizeof(g_logPath), "AudioStream.log");
  }
  FILE *f = nullptr;
  if (fopen_s(&f, g_logPath, "w") == 0 && f) std::fclose(f);
}

void StopActiveStream() {
  if (!g_activeStream) return;
  auto closeFn = *reinterpret_cast<const AilCloseStreamFn *>(IAT_AIL_CLOSE_STREAM);
  if (closeFn) closeFn(g_activeStream);
  g_activeStream = nullptr;
}

bool ResolveAudioPath(const char *relPath, char *outPath, size_t outSize) {
  if (!relPath || relPath[0] == '\0') return false;
  char norm[MAX_PATH] = {};
  size_t len = 0;
  for (; relPath[len] != '\0' && len + 1 < sizeof(norm); ++len) {
    norm[len] = (relPath[len] == '/') ? '\\' : relPath[len];
  }
  norm[len] = '\0';

  if (GetFileAttributesA(norm) != INVALID_FILE_ATTRIBUTES) {
    std::snprintf(outPath, outSize, "%s", norm);
    return true;
  }

  std::snprintf(outPath, outSize, "%s%s", g_gameDir, norm);
  if (GetFileAttributesA(outPath) != INVALID_FILE_ATTRIBUTES) {
    return true;
  }

  std::snprintf(outPath, outSize, "%smodloader\\Eventide\\%s", g_gameDir, norm);
  if (GetFileAttributesA(outPath) != INVALID_FILE_ATTRIBUTES) {
    return true;
  }

  return false;
}

void PlayStream(const char *relPath, bool loop, float volume) {
  StopActiveStream();

  void *dig = *reinterpret_cast<void **>(ADDR_DIG_DRIVER);
  auto openFn = *reinterpret_cast<const AilOpenStreamFn *>(IAT_AIL_OPEN_STREAM);
  auto loopFn = *reinterpret_cast<const AilSetStreamLoopCountFn *>(IAT_AIL_SET_STREAM_LOOP_COUNT);
  auto volFn = *reinterpret_cast<const AilSetStreamVolumeFn *>(IAT_AIL_SET_STREAM_VOLUME);
  auto startFn = *reinterpret_cast<const AilStartStreamFn *>(IAT_AIL_START_STREAM);
  if (!dig || !openFn || !startFn) {
    WriteLog("ERROR: MSS digital driver not ready for %s", relPath);
    return;
  }

  char fullPath[MAX_PATH] = {};
  if (!ResolveAudioPath(relPath, fullPath, sizeof(fullPath))) {
    WriteLog("WARN: Audio stream file not found: %s", relPath);
    return;
  }

  void *stream = openFn(dig, fullPath, 0);
  if (!stream) {
    WriteLog("ERROR: AIL_open_stream failed: %s", fullPath);
    return;
  }

  if (loopFn) loopFn(stream, loop ? 0 : 1);
  if (volFn) {
    float clamped = volume;
    if (clamped < 0.0f) clamped = 0.0f;
    if (clamped > 1.0f) clamped = 1.0f;
    volFn(stream, static_cast<int32_t>(clamped * 127.0f + 0.5f));
  }
  startFn(stream);
  g_activeStream = stream;
  WriteLog("Playing stream: %s (loop=%d, vol=%.2f)", fullPath, loop ? 1 : 0, volume);
}

// Advance past and decode one GTA III SCM string parameter.
bool ReadStringParam(uint8_t *&p, char *out, size_t outSize) {
  if (outSize == 0) return false;
  out[0] = '\0';
  const uint8_t type = *p;
  if (type == 0x0E) {
    // Variable-length string (CLEO / Sanny Builder gta3_sbl)
    ++p;
    const uint8_t len = *p++;
    size_t copyLen = len < outSize - 1 ? len : outSize - 1;
    std::memcpy(out, p, copyLen);
    out[copyLen] = '\0';
    p += len;
    return true;
  }
  if (type == 0x09) {
    // Fixed 8-byte literal string
    ++p;
    size_t copyLen = 8 < outSize - 1 ? 8 : outSize - 1;
    std::memcpy(out, p, copyLen);
    out[copyLen] = '\0';
    p += 8;
    return true;
  }
  return false;
}

// Advance past and decode one numeric GTA III SCM parameter as float/int.
bool ReadNumberParam(uint8_t *script, uint8_t *&p, int32_t &outInt, float &outFloat) {
  const uint8_t type = *p++;
  switch (type) {
    case 0x01: { // int32
      int32_t v = 0;
      std::memcpy(&v, p, 4);
      p += 4;
      outInt = v;
      outFloat = static_cast<float>(v);
      return true;
    }
    case 0x02: { // global var offset (uint16)
      uint16_t off = 0;
      std::memcpy(&off, p, 2);
      p += 2;
      int32_t v = *reinterpret_cast<const int32_t *>(ADDR_SCRIPT_SPACE + off);
      float f = *reinterpret_cast<const float *>(ADDR_SCRIPT_SPACE + off);
      outInt = v;
      outFloat = f;
      return true;
    }
    case 0x03: { // local var index (uint16)
      uint16_t idx = 0;
      std::memcpy(&idx, p, 2);
      p += 2;
      // CRunningScript::m_aLocalVars starts at +0x3C in GTA III 1.0
      int32_t v = *reinterpret_cast<const int32_t *>(script + 0x3C + idx * 4);
      float f = *reinterpret_cast<const float *>(script + 0x3C + idx * 4);
      outInt = v;
      outFloat = f;
      return true;
    }
    case 0x04: { // int8
      int8_t v = static_cast<int8_t>(*p++);
      outInt = v;
      outFloat = static_cast<float>(v);
      return true;
    }
    case 0x05: { // int16
      int16_t v = 0;
      std::memcpy(&v, p, 2);
      p += 2;
      outInt = v;
      outFloat = static_cast<float>(v);
      return true;
    }
    case 0x06: { // GTA III float16 (fixed point / 16.0)
      int16_t v = 0;
      std::memcpy(&v, p, 2);
      p += 2;
      outFloat = static_cast<float>(v) / 16.0f;
      outInt = static_cast<int32_t>(outFloat);
      return true;
    }
    default:
      return false;
  }
}

uint8_t __fastcall Hook_ProcessOneCommand(void *script, void * /*edx*/) {
  auto *s = reinterpret_cast<uint8_t *>(script);
  auto &ip = *reinterpret_cast<uint32_t *>(s + 0x10);
  uint8_t *base = reinterpret_cast<uint8_t *>(ADDR_SCRIPT_SPACE);
  uint8_t *p = base + ip;

  const uint16_t rawOp = static_cast<uint16_t>(p[0]) |
                         (static_cast<uint16_t>(p[1]) << 8);
  const uint16_t opcode = rawOp & 0x7FFF;

  if (opcode == 0x0AAC) {
    // PLAY_AUDIO_STREAM_1CHANNEL (filename, loop, volume)
    p += 2;
    char filename[MAX_PATH] = {};
    int32_t loopInt = 0;
    float loopFlt = 0.0f;
    int32_t volInt = 0;
    float volFlt = 1.0f;
    if (ReadStringParam(p, filename, sizeof(filename)) &&
        ReadNumberParam(s, p, loopInt, loopFlt) &&
        ReadNumberParam(s, p, volInt, volFlt)) {
      ip = static_cast<uint32_t>(p - base);
      PlayStream(filename, loopInt != 0, volFlt);
      return 0;
    }
    WriteLog("ERROR: Failed to parse 0AAC params at ip=0x%08X", ip);
    return g_origProcessOneCmd(script);
  }

  if (opcode == 0x0AAD) {
    // STOP_AUDIO_STREAM_1CHANNEL ()
    p += 2;
    ip = static_cast<uint32_t>(p - base);
    StopActiveStream();
    return 0;
  }

  return g_origProcessOneCmd(script);
}

bool InstallHook() {
  auto *const site = reinterpret_cast<uint8_t *>(ADDR_PROCESS_ONE_CMD_CALL);
  if (site[0] != 0xE8) {
    WriteLog("ERROR: Expected E8 call at 0x%08X, found 0x%02X",
             static_cast<unsigned>(ADDR_PROCESS_ONE_CMD_CALL), site[0]);
    return false;
  }
  const int32_t curRel = *reinterpret_cast<const int32_t *>(site + 1);
  const uintptr_t target =
      ADDR_PROCESS_ONE_CMD_CALL + 5 + static_cast<uintptr_t>(curRel);
  g_origProcessOneCmd = reinterpret_cast<ProcessOneCommandFn>(target);

  DWORD oldProtect = 0;
  if (!VirtualProtect(site, 5, PAGE_EXECUTE_READWRITE, &oldProtect)) {
    WriteLog("ERROR: VirtualProtect failed at 0x%08X",
             static_cast<unsigned>(ADDR_PROCESS_ONE_CMD_CALL));
    return false;
  }
  const int32_t newRel = static_cast<int32_t>(
      reinterpret_cast<uintptr_t>(&Hook_ProcessOneCommand) -
      (ADDR_PROCESS_ONE_CMD_CALL + 5));
  *reinterpret_cast<int32_t *>(site + 1) = newRel;
  VirtualProtect(site, 5, oldProtect, &oldProtect);
  FlushInstructionCache(GetCurrentProcess(), site, 5);

  WriteLog("Hooked ProcessOneCommand call at 0x%08X (prev target=0x%08X, vanilla=0x%08X)",
           static_cast<unsigned>(ADDR_PROCESS_ONE_CMD_CALL),
           static_cast<unsigned>(target),
           static_cast<unsigned>(ADDR_PROCESS_ONE_CMD));
  return true;
}

} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD reason, LPVOID /*lpReserved*/) {
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    InitPaths(hModule);
    EventideDebug::InstallWatchpoint(hModule);
    InstallHook();
  } else if (reason == DLL_PROCESS_DETACH) {
    StopActiveStream();
  }
  return TRUE;
}
