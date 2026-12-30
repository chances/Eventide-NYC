#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include <windows.h>
#include "../common/DebugWatchpoint.h"
#include "../common/SpeedLimitApi.h"
#include "SpeedometerMath.hpp"

namespace {

// ============================================================================
// GTA III v1.0 addresses (verified against gta3 v1.0.exe)
// ============================================================================
constexpr uintptr_t ADDR_THE_CAMERA = 0x6FACF8;   // CCamera TheCamera
constexpr uintptr_t ADDR_TIME_MS = 0x885B48;      // CTimer::m_snTimeInMilliseconds
constexpr uintptr_t ADDR_RS_MAX_WIDTH = 0x8F436C; // RsGlobal.maximumWidth
constexpr uintptr_t ADDR_RS_MAX_HEIGHT = 0x8F4370; // RsGlobal.maximumHeight
constexpr uintptr_t ADDR_REPLAY_MODE = 0x95CD5B;  // CReplay::Mode
constexpr uintptr_t ADDR_USER_PAUSE = 0x95CD7C;   // CTimer::m_UserPause
constexpr uintptr_t ADDR_PREFS_SHOW_HUD =
    0x95CD89; // FrontEndMenuManager.m_PrefsShowHud
constexpr uintptr_t ADDR_CODE_PAUSE = 0x95CDB1; // CTimer::m_CodePause
constexpr uintptr_t ADDR_PLAYER_WB_STATE =
    0x9413C8; // CWorld::Players[0].m_nPlayerState (0 = WBSTATE_PLAYING)

constexpr uintptr_t ADDR_FIND_PLAYER_VEHICLE = 0x4A10C0;
constexpr uintptr_t ADDR_FIND_PLAYER_PED = 0x4A1150;
constexpr uintptr_t ADDR_MUSIC_INITIALISE = 0x57CF70; // boot hook
constexpr uintptr_t ADDR_HUD_DRAW = 0x5052A0;         // CHud::Draw
constexpr uintptr_t ADDR_SPRITE_SET_TEXTURE = 0x51EA40;
constexpr uintptr_t ADDR_SPRITE_SET_ADDRESSING = 0x51EAA0;
constexpr uintptr_t ADDR_SPRITE_DRAW = 0x51ED50;
constexpr uintptr_t ADDR_SPRITE_DRAW_QUAD = 0x51EE40; // ret 24h

constexpr uintptr_t ADDR_TXD_ADD_SLOT = 0x5274E0;
constexpr uintptr_t ADDR_TXD_FIND_SLOT = 0x5275D0;
constexpr uintptr_t ADDR_TXD_LOAD = 0x5276B0;
constexpr uintptr_t ADDR_TXD_SET_CURRENT = 0x5278C0;
constexpr uintptr_t ADDR_TXD_PUSH_CURRENT = 0x527900;
constexpr uintptr_t ADDR_TXD_POP_CURRENT = 0x527910;
constexpr uintptr_t ADDR_TXD_ADD_REF = 0x527930;

constexpr uintptr_t ADDR_ONSCREEN_COUNTER_TEXT = 0x86224A;      // char[10]
constexpr uintptr_t ADDR_ONSCREEN_COUNTER_PROCESSED = 0x8622AB; // uint8_t

constexpr uintptr_t ADDR_FONT_PRINT_STRING = 0x500F50;
constexpr uintptr_t ADDR_FONT_DRAW_FONTS = 0x501B50;
constexpr uintptr_t ADDR_FONT_SET_SCALE = 0x501B80;
constexpr uintptr_t ADDR_FONT_SET_COLOR = 0x501BD0;
constexpr uintptr_t ADDR_FONT_SET_JUSTIFY_OFF = 0x501C80;
constexpr uintptr_t ADDR_FONT_SET_CENTRE_ON = 0x501C90;
constexpr uintptr_t ADDR_FONT_SET_CENTRE_OFF = 0x501CB0;
constexpr uintptr_t ADDR_FONT_SET_WRAPX = 0x501CC0;
constexpr uintptr_t ADDR_FONT_SET_CENTRE_SIZE = 0x501CD0;
constexpr uintptr_t ADDR_FONT_SET_BACKGROUND_OFF = 0x501CF0;
constexpr uintptr_t ADDR_FONT_SET_RIGHT_JUSTIFY_OFF = 0x501D70;
constexpr uintptr_t ADDR_FONT_SET_PROP_ON = 0x501DA0;
constexpr uintptr_t ADDR_FONT_SET_FONT_STYLE = 0x501DB0;
constexpr uintptr_t ADDR_FONT_SET_DROP_SHADOW_POS = 0x501E70;

// CPlayerPed / CVehicle offsets
constexpr size_t OFF_CAM_WIDESCREEN = 0x70;
constexpr size_t OFF_ENTITY_MODEL_INDEX = 0x5C;  // int16_t
constexpr size_t OFF_PHYSICAL_MOVE_SPEED = 0x78; // float[3]
constexpr size_t OFF_VEH_DRIVER = 0x1A4;         // CPed*
constexpr size_t OFF_VEH_HEALTH = 0x200;         // float
constexpr size_t OFF_VEH_CLASS = 0x284;          // uint32_t
constexpr size_t OFF_ENTITY_FLAGS_50 = 0x50;     // m_nType:3 | m_nStatus:5

constexpr uint8_t REPLAY_MODE_PLAYBACK = 1;
constexpr uint8_t WBSTATE_PLAYING = 0;
constexpr uint8_t STATUS_WRECKED = 5;
constexpr int16_t FONT_HEADING = 2; // font1 (Pricedown headings)
constexpr float SPEED_TO_MPH = 111.8468f; // 50 * 2.23693629
constexpr uint32_t TEXTURE_ADDR_CLAMP = 3; // rwTEXTUREADDRESSCLAMP

constexpr char kTxdFileName[] = "eventide_speedo.txd";
constexpr char kTxdSlotName[] = "evspeed";
constexpr char kTrafficLawModule[] = "TrafficLaw.asi";
constexpr char kSpeedLimitExport[] = "EventideGetSpeedLimit";

// Sprite indices into g_sprites, in the order the TXD defines them.
enum SpriteId : size_t {
  kSpriteDial,
  kSpriteNeedle,
  kSpriteEngine,
  kSpriteSign25,
  kSpriteSign40,
  kSpriteSign50,
  kSpriteSign55,
  kSpriteSign65,
  kSpriteCount
};
constexpr const char *kSpriteTexNames[kSpriteCount] = {
    "spdial",  "spneedle", "spengine", "splim25",
    "splim40", "splim50",  "splim55",  "splim65",
};

// ============================================================================
// Structs & function types
// ============================================================================
struct CRect {
  float left;
  float bottom;
  float right;
  float top;
};

struct CRGBA {
  uint8_t r;
  uint8_t g;
  uint8_t b;
  uint8_t a;
};

struct CSprite2d {
  void *m_pTexture = nullptr;
};

using HudDrawFn = void(__cdecl *)();
using MusicBoolFn = bool(__thiscall *)(void *self);
using FindPlayerPedFn = void *(__cdecl *)();
using FindPlayerVehicleFn = void *(__cdecl *)();

using SpriteSetTexFn = void(__thiscall *)(CSprite2d *self, const char *name);
using SpriteSetAddrFn = void(__thiscall *)(CSprite2d *self, int32_t addr);
using SpriteDrawFn = void(__thiscall *)(CSprite2d *self, const CRect *rect,
                                        const CRGBA *col);
using SpriteDrawQuadFn = void(__thiscall *)(CSprite2d *self, float x1, float y1,
                                            float x2, float y2, float x3,
                                            float y3, float x4, float y4,
                                            const CRGBA *col);

using TxdAddSlotFn = int32_t(__cdecl *)(const char *name);
using TxdFindSlotFn = int32_t(__cdecl *)(const char *name);
using TxdLoadFn = uint8_t(__cdecl *)(int32_t slot, const char *path);
using TxdSetCurrentFn = void(__cdecl *)(int32_t slot);
using TxdPushPopFn = void(__cdecl *)();
using TxdAddRefFn = int32_t(__cdecl *)(int32_t slot);

using FontVoidFn = void(__cdecl *)();
using FontFloatFn = void(__cdecl *)(float v);
using FontScaleFn = void(__cdecl *)(float w, float h);
using FontColorFn = void(__cdecl *)(const CRGBA *color);
using FontStyleFn = void(__cdecl *)(int16_t style);
using FontDropShadowFn = void(__cdecl *)(int16_t pos);
using FontPrintStringFn = void(__cdecl *)(float x, float y, const wchar_t *s);

// ============================================================================
// Hook bookkeeping
// ============================================================================
struct HookEntry {
  uintptr_t addr = 0;
  uint8_t origBytes[16] = {};
  size_t patchLen = 0;
  uint8_t *trampoline = nullptr;
  bool active = false;
};

// CHud::Draw entry: `push ebx; push esi; push edi; push ebp; sub esp, 478h`
constexpr uint8_t kHudPrologue[10] = {0x53, 0x56, 0x57, 0x55, 0x81,
                                      0xEC, 0x78, 0x04, 0x00, 0x00};
// cMusicManager::Initialise entry: `push ebx; push esi; mov esi, ecx; push edi;
// push ebp` (6 bytes, ends on an instruction boundary)
constexpr uint8_t kInitPrologue[6] = {0x53, 0x56, 0x89, 0xCE, 0x57, 0x55};

// Speed-limit sign and vehicle-health counter colours
constexpr CRGBA kWhite{255, 255, 255, 255};
constexpr CRGBA kSignFlashTint{255, 90, 90, 255};
constexpr CRGBA kLampOff{60, 60, 60, 255};
constexpr CRGBA kLampAmber{255, 176, 0, 255};
constexpr CRGBA kLampRed{235, 40, 40, 255};
constexpr CRGBA kLampRedDim{90, 20, 20, 255};

// ============================================================================
// State
// ============================================================================
std::string g_logPath;
std::string g_txdPath;
std::vector<HookEntry> g_hooks;

HudDrawFn g_origHudDraw = nullptr;
MusicBoolFn g_origInitialise = nullptr;
bool g_hudHookInstalled = false;

CSprite2d g_sprites[kSpriteCount] = {};
bool g_texAttempted = false;
bool g_texReady = false;

// Set by SPEED_LIMIT_HUD in .env at build time. Off unless the build defines it.
#ifndef EVENTIDE_SPEED_LIMIT_HUD
#define EVENTIDE_SPEED_LIMIT_HUD 0
#endif
bool g_showSpeedLimit = EVENTIDE_SPEED_LIMIT_HUD != 0;

bool g_limitAttempted = false;
EventideGetSpeedLimitFn g_getSpeedLimit = nullptr;

float g_shownMph = 0.0f;
uint32_t g_lastDrawMs = 0;
void *g_lastVeh = nullptr;
bool g_clusterDrawnLastFrame = false;

// ============================================================================
// Utilities
// ============================================================================
template <typename T> inline T &FieldAt(void *base, size_t off) {
  return *reinterpret_cast<T *>(reinterpret_cast<uintptr_t>(base) + off);
}

template <typename T> inline const T &FieldAt(const void *base, size_t off) {
  return *reinterpret_cast<const T *>(reinterpret_cast<uintptr_t>(base) + off);
}

inline uint32_t TimeMs() {
  return *reinterpret_cast<const uint32_t *>(ADDR_TIME_MS);
}

void WriteLog(const char *line) {
  if (g_logPath.empty() || !line) {
    return;
  }
  HANDLE f = CreateFileA(g_logPath.c_str(), FILE_APPEND_DATA,
                         FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                         OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (f == INVALID_HANDLE_VALUE) {
    return;
  }
  DWORD written = 0;
  WriteFile(f, line, static_cast<DWORD>(std::strlen(line)), &written, nullptr);
  WriteFile(f, "\r\n", 2, &written, nullptr);
  CloseHandle(f);
}

void InitPaths(HMODULE hModule) {
  char exeBuf[MAX_PATH] = {};
  if (GetModuleFileNameA(nullptr, exeBuf, MAX_PATH) > 0) {
    const std::string full(exeBuf);
    const size_t pos = full.find_last_of("\\/");
    g_logPath = (pos != std::string::npos)
                    ? full.substr(0, pos) + "\\Speedometer.log"
                    : "Speedometer.log";
  } else {
    g_logPath = "Speedometer.log";
  }
  HANDLE f = CreateFileA(g_logPath.c_str(), GENERIC_WRITE,
                         FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                         CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (f != INVALID_HANDLE_VALUE) {
    CloseHandle(f);
  }

  char modBuf[MAX_PATH] = {};
  if (GetModuleFileNameA(hModule, modBuf, MAX_PATH) > 0) {
    const std::string full(modBuf);
    const size_t pos = full.find_last_of("\\/");
    if (pos != std::string::npos) {
      g_txdPath = full.substr(0, pos + 1) + kTxdFileName;
    }
  }
}

// Writes `E9 rel32` at addr and pads the rest of patchLen with NOPs.
bool PatchJumpTo(uintptr_t addr, size_t patchLen, uintptr_t target) {
  DWORD oldProt = 0;
  if (!VirtualProtect(reinterpret_cast<void *>(addr), patchLen,
                      PAGE_EXECUTE_READWRITE, &oldProt)) {
    return false;
  }
  uint8_t *at = reinterpret_cast<uint8_t *>(addr);
  at[0] = 0xE9;
  *reinterpret_cast<int32_t *>(at + 1) =
      static_cast<int32_t>(target - (addr + 5));
  for (size_t k = 5; k < patchLen; ++k) {
    at[k] = 0x90;
  }
  DWORD ignored = 0;
  VirtualProtect(reinterpret_cast<void *>(addr), patchLen, oldProt, &ignored);
  FlushInstructionCache(GetCurrentProcess(), reinterpret_cast<void *>(addr),
                        patchLen);
  return true;
}

// Detours addr to hookAddr. If the entry already starts with E9, another
// plugin has hooked it: chain to that target. Otherwise the entry must match
// the expected prologue, which is copied to a trampoline that resumes after it.
template <typename FnPtr>
bool InstallDetour(uintptr_t addr, const uint8_t *prologue, size_t prologueLen,
                   uintptr_t hookAddr, FnPtr *outOrig, const char *tag) {
  const uint8_t *src = reinterpret_cast<const uint8_t *>(addr);
  char msg[160] = {};

  if (src[0] == 0xE9) {
    const int32_t existingRel = *reinterpret_cast<const int32_t *>(src + 1);
    const uintptr_t existingTarget = addr + 5 + existingRel;
    *outOrig = reinterpret_cast<FnPtr>(existingTarget);

    HookEntry entry;
    entry.addr = addr;
    entry.patchLen = 5;
    std::memcpy(entry.origBytes, src, 5);
    if (!PatchJumpTo(addr, 5, hookAddr)) {
      std::snprintf(msg, sizeof(msg), "%s hook (chained) FAILED: VirtualProtect",
                    tag);
      WriteLog(msg);
      return false;
    }
    entry.active = true;
    g_hooks.push_back(entry);
    std::snprintf(msg, sizeof(msg), "%s hook OK (chained to existing E9)", tag);
    WriteLog(msg);
    return true;
  }

  if (std::memcmp(src, prologue, prologueLen) != 0) {
    std::snprintf(msg, sizeof(msg),
                  "%s hook NOT installed: unexpected prologue bytes", tag);
    WriteLog(msg);
    return false;
  }

  uint8_t *tramp = static_cast<uint8_t *>(
      VirtualAlloc(nullptr, 32, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE));
  if (!tramp) {
    std::snprintf(msg, sizeof(msg), "%s hook FAILED: VirtualAlloc", tag);
    WriteLog(msg);
    return false;
  }
  std::memcpy(tramp, src, prologueLen);
  tramp[prologueLen] = 0xE9;
  *reinterpret_cast<int32_t *>(tramp + prologueLen + 1) = static_cast<int32_t>(
      (addr + prologueLen) -
      (reinterpret_cast<uintptr_t>(tramp) + prologueLen + 5));
  FlushInstructionCache(GetCurrentProcess(), tramp, prologueLen + 5);

  HookEntry entry;
  entry.addr = addr;
  entry.patchLen = prologueLen;
  entry.trampoline = tramp;
  std::memcpy(entry.origBytes, src, prologueLen);
  if (!PatchJumpTo(addr, prologueLen, hookAddr)) {
    VirtualFree(tramp, 0, MEM_RELEASE);
    std::snprintf(msg, sizeof(msg), "%s hook FAILED: VirtualProtect", tag);
    WriteLog(msg);
    return false;
  }
  entry.active = true;
  g_hooks.push_back(entry);
  *outOrig = reinterpret_cast<FnPtr>(tramp);
  std::snprintf(msg, sizeof(msg), "%s hook OK (prologue %zu bytes)", tag,
                prologueLen);
  WriteLog(msg);
  return true;
}

void RemoveAllHooks() {
  for (auto it = g_hooks.rbegin(); it != g_hooks.rend(); ++it) {
    if (!it->active) {
      continue;
    }
    DWORD oldProt = 0;
    if (VirtualProtect(reinterpret_cast<void *>(it->addr), it->patchLen,
                       PAGE_EXECUTE_READWRITE, &oldProt)) {
      std::memcpy(reinterpret_cast<void *>(it->addr), it->origBytes,
                  it->patchLen);
      VirtualProtect(reinterpret_cast<void *>(it->addr), it->patchLen, oldProt,
                     &oldProt);
      FlushInstructionCache(GetCurrentProcess(),
                            reinterpret_cast<void *>(it->addr), it->patchLen);
    }
    if (it->trampoline) {
      VirtualFree(it->trampoline, 0, MEM_RELEASE);
      it->trampoline = nullptr;
    }
    it->active = false;
  }
  g_hooks.clear();
}

// ============================================================================
// Textures
// ============================================================================
// Loads eventide_speedo.txd once into slot "evspeed". The cluster and the
// counter change only run when all eight sprites have a texture.
void EnsureTexturesLoaded() {
  if (g_texAttempted) {
    return;
  }
  g_texAttempted = true;

  if (g_txdPath.empty() ||
      GetFileAttributesA(g_txdPath.c_str()) == INVALID_FILE_ATTRIBUTES) {
    WriteLog("eventide_speedo.txd not found: cluster and counter change disabled");
    return;
  }

  const auto findSlot = reinterpret_cast<TxdFindSlotFn>(ADDR_TXD_FIND_SLOT);
  const auto addSlot = reinterpret_cast<TxdAddSlotFn>(ADDR_TXD_ADD_SLOT);
  const auto loadTxd = reinterpret_cast<TxdLoadFn>(ADDR_TXD_LOAD);
  const auto addRef = reinterpret_cast<TxdAddRefFn>(ADDR_TXD_ADD_REF);
  const auto pushCurrent =
      reinterpret_cast<TxdPushPopFn>(ADDR_TXD_PUSH_CURRENT);
  const auto popCurrent = reinterpret_cast<TxdPushPopFn>(ADDR_TXD_POP_CURRENT);
  const auto setCurrent =
      reinterpret_cast<TxdSetCurrentFn>(ADDR_TXD_SET_CURRENT);
  const auto setTex = reinterpret_cast<SpriteSetTexFn>(ADDR_SPRITE_SET_TEXTURE);
  const auto setAddr =
      reinterpret_cast<SpriteSetAddrFn>(ADDR_SPRITE_SET_ADDRESSING);

  int32_t slot = findSlot(kTxdSlotName);
  if (slot == -1) {
    slot = addSlot(kTxdSlotName);
  }
  if (slot != -1 && loadTxd(slot, g_txdPath.c_str()) != 0) {
    addRef(slot);
    pushCurrent();
    setCurrent(slot);
    for (size_t i = 0; i < kSpriteCount; ++i) {
      setTex(&g_sprites[i], kSpriteTexNames[i]);
    }
    popCurrent();
  }

  bool all = true;
  for (size_t i = 0; i < kSpriteCount; ++i) {
    if (g_sprites[i].m_pTexture == nullptr) {
      all = false;
    } else {
      setAddr(&g_sprites[i], static_cast<int32_t>(TEXTURE_ADDR_CLAMP));
    }
  }
  g_texReady = all;
  WriteLog(all ? "eventide_speedo.txd loaded: 8 of 8 sprites"
               : "eventide_speedo.txd incomplete: cluster and counter change disabled");
}

// ============================================================================
// Counter
// ============================================================================
// Hides the "Vehicle Health" on-screen counter before CHud::Draw runs. Only the
// exact key is matched, so a wrong address could never hide another counter.
void HideVehicleHealthCounter() {
  if (!g_texReady) {
    return;
  }
  const char *key = reinterpret_cast<const char *>(ADDR_ONSCREEN_COUNTER_TEXT);
  if (std::strncmp(key, "VEHHEAL", 10) == 0) {
    *reinterpret_cast<uint8_t *>(ADDR_ONSCREEN_COUNTER_PROCESSED) = 0;
  }
}

// ============================================================================
// Speed limit source (TrafficLaw.asi export)
// ============================================================================
bool QuerySpeedLimit(EventideSpeedLimit *out) {
  if (!g_limitAttempted) {
    g_limitAttempted = true;
    HMODULE tl = GetModuleHandleA(kTrafficLawModule);
    if (tl) {
      g_getSpeedLimit = reinterpret_cast<EventideGetSpeedLimitFn>(
          GetProcAddress(tl, kSpeedLimitExport));
    }
    WriteLog(g_getSpeedLimit ? "TrafficLaw speed limit export found"
                             : "TrafficLaw speed limit export not found: sign hidden");
  }
  if (!g_getSpeedLimit) {
    return false;
  }
  *out = EventideSpeedLimit{0, 0.0f, 0};
  return g_getSpeedLimit(out) != 0;
}

// Posted limit to sprite. Returns -1 for values the TXD has no sign for.
int SignSpriteFor(int32_t postedMph) {
  switch (postedMph) {
  case 25:
    return static_cast<int>(kSpriteSign25);
  case 40:
    return static_cast<int>(kSpriteSign40);
  case 50:
    return static_cast<int>(kSpriteSign50);
  case 55:
    return static_cast<int>(kSpriteSign55);
  case 65:
    return static_cast<int>(kSpriteSign65);
  default:
    return -1;
  }
}

// ============================================================================
// Drawing
// ============================================================================
void DrawSprite(size_t id, const speedo::Box &box, const CRGBA &color) {
  CSprite2d *sp = &g_sprites[id];
  if (sp->m_pTexture == nullptr) {
    return;
  }
  // CRect is {left, bottom, right, top}; bottom has the larger screen y.
  CRect rect{box.left, box.bottom, box.right, box.top};
  const auto draw = reinterpret_cast<SpriteDrawFn>(ADDR_SPRITE_DRAW);
  draw(sp, &rect, &color);
}

void DrawSpriteQuad(size_t id, const speedo::Quad &q, const CRGBA &color) {
  CSprite2d *sp = &g_sprites[id];
  if (sp->m_pTexture == nullptr) {
    return;
  }
  const auto drawQuad =
      reinterpret_cast<SpriteDrawQuadFn>(ADDR_SPRITE_DRAW_QUAD);
  // 1 = bottom-left, 2 = bottom-right, 3 = top-left, 4 = top-right
  drawQuad(sp, q.bottomLeft.x, q.bottomLeft.y, q.bottomRight.x,
           q.bottomRight.y, q.topLeft.x, q.topLeft.y, q.topRight.x,
           q.topRight.y, &color);
}

CRGBA LampColor(speedo::Lamp lamp) {
  if (lamp == speedo::Lamp::Amber) {
    return kLampAmber;
  }
  if (lamp == speedo::Lamp::RedOn) {
    return kLampRed;
  }
  if (lamp == speedo::Lamp::RedDim) {
    return kLampRedDim;
  }
  return kLampOff;
}

void DrawReadout(const speedo::Layout &layout, float mph, int32_t screenW,
                 float u) {
  // Integer mph, clamped to 0..999. NaN reads as 0.
  float shown = std::isfinite(mph) ? mph : 0.0f;
  if (shown < 0.0f) {
    shown = 0.0f;
  } else if (shown > 999.0f) {
    shown = 999.0f;
  }
  const int value = static_cast<int>(shown + 0.5f);

  wchar_t text[8] = {};
  std::swprintf(text, sizeof(text) / sizeof(text[0]), L"%d", value);

  auto setJustifyOff = reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_JUSTIFY_OFF);
  auto setCentreOn = reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_CENTRE_ON);
  auto setCentreOff = reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_CENTRE_OFF);
  auto setCentreSize = reinterpret_cast<FontFloatFn>(ADDR_FONT_SET_CENTRE_SIZE);
  auto setWrapx = reinterpret_cast<FontFloatFn>(ADDR_FONT_SET_WRAPX);
  auto setBgOff = reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_BACKGROUND_OFF);
  auto setRightOff =
      reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_RIGHT_JUSTIFY_OFF);
  auto setPropOn = reinterpret_cast<FontVoidFn>(ADDR_FONT_SET_PROP_ON);
  auto setFontStyle = reinterpret_cast<FontStyleFn>(ADDR_FONT_SET_FONT_STYLE);
  auto setDropShadow =
      reinterpret_cast<FontDropShadowFn>(ADDR_FONT_SET_DROP_SHADOW_POS);
  auto setScale = reinterpret_cast<FontScaleFn>(ADDR_FONT_SET_SCALE);
  auto setColor = reinterpret_cast<FontColorFn>(ADDR_FONT_SET_COLOR);
  auto printString = reinterpret_cast<FontPrintStringFn>(ADDR_FONT_PRINT_STRING);
  auto drawFonts = reinterpret_cast<FontVoidFn>(ADDR_FONT_DRAW_FONTS);

  const float wrapWidth = static_cast<float>(screenW);
  setJustifyOff();
  setRightOff();
  setBgOff();
  setCentreOn();
  setWrapx(wrapWidth);
  setCentreSize(wrapWidth);
  setPropOn();
  setFontStyle(FONT_HEADING);
  setDropShadow(0);
  // Glyph cell is 20 * scaleY tall and PrintString's y is its TOP edge. At
  // scaleY = 0.6u the digit ink (rows 8..31 of 40) sits at +19.5u..+26.4u below
  // the dial centre, inside the dial's inset and above the engine lamp
  // (+31.5u). layout.readout is the intended centre, so start 5.9u above it.
  setScale(0.35f * u, 0.6f * u);

  const CRGBA white = kWhite;
  setColor(&white);
  printString(layout.readout.x, layout.readout.y - 5.9f * u, text);
  drawFonts();

  setCentreOff();
}

// CEntity status bits: m_nType:3 in the low bits, m_nStatus:5 above them.
inline uint8_t GetEntityStatus(const void *entity) {
  return (FieldAt<uint8_t>(entity, OFF_ENTITY_FLAGS_50) >> 3) & 0x1F;
}

void DrawCluster() {
  if (*reinterpret_cast<const uint8_t *>(ADDR_REPLAY_MODE) ==
          REPLAY_MODE_PLAYBACK ||
      *reinterpret_cast<const uint8_t *>(ADDR_PREFS_SHOW_HUD) == 0 ||
      *reinterpret_cast<const uint8_t *>(ADDR_USER_PAUSE) != 0 ||
      *reinterpret_cast<const uint8_t *>(ADDR_CODE_PAUSE) != 0 ||
      *reinterpret_cast<const uint8_t *>(ADDR_THE_CAMERA + OFF_CAM_WIDESCREEN) !=
          0 ||
      *reinterpret_cast<const uint8_t *>(ADDR_PLAYER_WB_STATE) !=
          WBSTATE_PLAYING) {
    g_clusterDrawnLastFrame = false;
    return;
  }

  const auto findPlayerPed =
      reinterpret_cast<FindPlayerPedFn>(ADDR_FIND_PLAYER_PED);
  const auto findPlayerVeh =
      reinterpret_cast<FindPlayerVehicleFn>(ADDR_FIND_PLAYER_VEHICLE);
  void *playerPed = findPlayerPed();
  void *playerVeh = findPlayerVeh();

  if (playerPed == nullptr || playerVeh == nullptr ||
      FieldAt<void *>(playerVeh, OFF_VEH_DRIVER) != playerPed ||
      GetEntityStatus(playerVeh) == STATUS_WRECKED ||
      !speedo::IsClusterVehicle(FieldAt<uint32_t>(playerVeh, OFF_VEH_CLASS),
                                FieldAt<int16_t>(playerVeh, OFF_ENTITY_MODEL_INDEX))) {
    g_clusterDrawnLastFrame = false;
    return;
  }
  if (!g_texReady) {
    g_clusterDrawnLastFrame = false;
    return;
  }

  const int32_t screenW = *reinterpret_cast<const int32_t *>(ADDR_RS_MAX_WIDTH);
  const int32_t screenH =
      *reinterpret_cast<const int32_t *>(ADDR_RS_MAX_HEIGHT);
  if (screenW <= 0 || screenH <= 0) {
    g_clusterDrawnLastFrame = false;
    return;
  }

  const uint32_t nowMs = TimeMs();
  const float *vel = &FieldAt<float>(playerVeh, OFF_PHYSICAL_MOVE_SPEED);
  const float mph = std::sqrt(vel[0] * vel[0] + vel[1] * vel[1]) * SPEED_TO_MPH;

  // Needle eases toward the real speed. Restart from the real speed when the
  // vehicle changes or the cluster was not drawn last frame.
  if (!g_clusterDrawnLastFrame || g_lastVeh != playerVeh) {
    g_shownMph = mph;
  }
  g_shownMph = speedo::SmoothMph(g_shownMph, mph, nowMs - g_lastDrawMs);
  g_lastDrawMs = nowMs;
  g_lastVeh = playerVeh;
  g_clusterDrawnLastFrame = true;

  const speedo::Layout layout = speedo::ComputeLayout(screenW, screenH);
  const float u = static_cast<float>(screenH) / 448.0f;
  const float health = FieldAt<float>(playerVeh, OFF_VEH_HEALTH);
  const speedo::Lamp lamp = speedo::EngineLamp(health, nowMs);

  // Speed limit sign: only when TrafficLaw exports a limit for this frame.
  speedo::SignState signState = speedo::SignState::Hidden;
  int signSprite = -1;
  EventideSpeedLimit limit{0, 0.0f, 0};
  if (g_showSpeedLimit && QuerySpeedLimit(&limit)) {
    signSprite = SignSpriteFor(limit.postedMph);
    if (signSprite >= 0) {
      signState = speedo::SpeedSign(limit.postedMph, limit.ticketMph,
                                    limit.ticketsActive != 0, mph, nowMs);
    }
  }

  // Order: dial, lamp, needle, readout, sign.
  DrawSprite(kSpriteDial, layout.dial, kWhite);
  DrawSprite(kSpriteEngine, layout.engine, LampColor(lamp));
  DrawSpriteQuad(kSpriteNeedle,
                 speedo::RotatedQuad(layout.dial,
                                     speedo::NeedleDegrees(g_shownMph)),
                 kWhite);
  DrawReadout(layout, mph, screenW, u);
  if (signState != speedo::SignState::Hidden) {
    const CRGBA tint =
        (signState == speedo::SignState::FlashRed) ? kSignFlashTint : kWhite;
    DrawSprite(static_cast<size_t>(signSprite), layout.sign, tint);
  }
}

// ============================================================================
// Hooks
// ============================================================================
void __cdecl Hook_HudDraw() {
  EnsureTexturesLoaded();
  HideVehicleHealthCounter();
  g_origHudDraw();
  DrawCluster();
}

void InstallHudHook() {
  if (g_hudHookInstalled) {
    return;
  }
  g_hudHookInstalled = true;
  InstallDetour(ADDR_HUD_DRAW, kHudPrologue, sizeof(kHudPrologue),
                reinterpret_cast<uintptr_t>(&Hook_HudDraw), &g_origHudDraw,
                "CHud::Draw");
}

bool __fastcall Hook_Initialise(void *self, uintptr_t) {
  const bool ok = g_origInitialise(self);
  InstallHudHook();
  return ok;
}

void InstallBootHook() {
  InstallDetour(ADDR_MUSIC_INITIALISE, kInitPrologue, sizeof(kInitPrologue),
                reinterpret_cast<uintptr_t>(&Hook_Initialise), &g_origInitialise,
                "cMusicManager::Initialise");
}

} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD reason, LPVOID lpReserved) {
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    EventideDebug::InstallWatchpoint(hModule);
    InitPaths(hModule);
    InstallBootHook();
  } else if (reason == DLL_PROCESS_DETACH) {
    if (lpReserved == nullptr) {
      RemoveAllHooks();
    }
  }
  return TRUE;
}
