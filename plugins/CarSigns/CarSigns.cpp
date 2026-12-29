#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#include <windows.h>

namespace {

// GTA III v1.0 addresses
constexpr uintptr_t ADDR_CALL_SCRIPTS_PROCESS = 0x0048C5DE; // inside CGame::Process()
constexpr uintptr_t ADDR_SCRIPT_SPACE = 0x0074B248;         // CTheScripts::ScriptSpace

constexpr int32_t VAR_IDX_PORTLAND_CARS = 4980;  // $CarSalesListMask
constexpr int32_t VAR_IDX_STAUNTON_CARS = 4990;  // $StauntonCars
constexpr int32_t VAR_IDX_SHORESIDE_CARS = 4991; // $ShoresideCars

constexpr uintptr_t ADDR_MENU_ACTIVE = 0x008F5AE9; // uint8_t
constexpr uintptr_t ADDR_USER_PAUSE = 0x0095CD7C;  // uint8_t
constexpr uintptr_t ADDR_CODE_PAUSE = 0x0095CDB1;  // uint8_t

constexpr uintptr_t ADDR_TXD_FIND_SLOT = 0x005275D0;
constexpr uintptr_t ADDR_TXD_POOL_PTR = 0x008F5FB8; // CPool<TxdDef>* CTxdStore::ms_pTxdPool
constexpr uintptr_t ADDR_RW_RASTER_LOCK = 0x005AD9D0;
constexpr uintptr_t ADDR_RW_RASTER_UNLOCK = 0x005AD6F0;

struct RwRaster {
  void *parent;      // +0x00
  uint8_t *cpPixels; // +0x04
  uint8_t *palette;  // +0x08
  int32_t width;     // +0x0C
  int32_t height;    // +0x10
  int32_t depth;     // +0x14
  int32_t stride;    // +0x18
};

struct RwLLLink {
  RwLLLink *next;
  RwLLLink *prev;
};

struct RwTexDictionary {
  uint8_t object[8];       // +0x00
  RwLLLink texturesInDict; // +0x08
};

struct RwTexture {
  RwRaster *raster;       // +0x00
  RwTexDictionary *dict;  // +0x04
  RwLLLink lInDictionary; // +0x08
  char name[32];          // +0x10
};

struct TxdPool {
  uint8_t *objects; // +0x00 (stride 0x1C, TxdDef::m_pRwTxd at +0x00)
  uint8_t *flags;   // +0x04
  int32_t size;     // +0x08
};

using ScriptsProcessFn = void(__cdecl *)();
using TxdFindSlotFn = int32_t(__cdecl *)(const char *name);
using RwRasterLockFn = uint8_t *(__cdecl *)(RwRaster *raster, uint8_t level,
                                            int32_t lockMode);
using RwRasterUnlockFn = RwRaster *(__cdecl *)(RwRaster *raster);

struct CarListEntry {
  uint32_t bitMask;
  int col;
  int row;
  float halfW;
};

constexpr CarListEntry kPortlandEntries[] = {
    {1u << 0, 0, 0, 68.0f},   // Kuruma
    {1u << 1, 0, 1, 82.0f},   // Perennial
    {1u << 2, 0, 2, 72.0f},   // Manana
    {1u << 3, 0, 3, 88.0f},   // Police Car
    {1u << 4, 0, 4, 48.0f},   // Taxi
    {1u << 5, 0, 5, 66.0f},   // Cabbie
    {1u << 6, 1, 0, 70.0f},   // Stallion
    {1u << 7, 1, 1, 54.0f},   // Idaho
    {1u << 8, 1, 2, 76.0f},   // Sentinel
    {1u << 9, 1, 3, 106.0f},  // Chrysler 200
    {1u << 10, 1, 4, 86.0f},  // Esperanto
    {1u << 11, 1, 5, 58.0f},  // Blista
};

constexpr CarListEntry kStauntonEntries[] = {
    {1u << 0, 0, 0, 66.0f},   // Stinger
    {1u << 1, 0, 1, 74.0f},   // Cheetah
    {1u << 2, 0, 2, 74.0f},   // Banshee
    {1u << 3, 0, 3, 74.0f},   // Infernus
    {1u << 4, 0, 4, 110.0f},  // Yakuza Stinger
    {1u << 5, 1, 0, 112.0f},  // Diablo Stallion
    {1u << 6, 1, 1, 96.0f},   // BF Injection
    {1u << 8, 1, 2, 94.0f},   // Landstalker (bit 8 = 256)
    {1u << 7, 1, 3, 82.0f},   // Securicar (bit 7 = 128)
};

constexpr CarListEntry kShoresideEntries[] = {
    {1u << 0, 0, 0, 64.0f},   // Bobcat
    {1u << 1, 0, 1, 50.0f},   // Pony
    {1u << 2, 0, 2, 64.0f},   // Rumpo
    {1u << 3, 0, 3, 50.0f},   // Mule
    {1u << 4, 0, 4, 68.0f},   // Yankee
    {1u << 5, 0, 5, 94.0f},   // Linerunner
    {1u << 6, 1, 0, 68.0f},   // Flatbed
    {1u << 8, 1, 1, 102.0f},  // Mr Whoopee
    {1u << 9, 1, 2, 102.0f},  // Barracks OL
    {1u << 10, 1, 3, 82.0f},  // Firetruck
    {1u << 11, 1, 4, 78.0f},  // Enforcer
    {1u << 12, 1, 5, 82.0f},  // Securicar
};

struct CarListBoardState {
  const char *txdName;
  const char *texName;
  int32_t varIdx;
  int rows;
  const CarListEntry *entries;
  size_t entryCount;
  RwRaster *lastRaster;
  uint32_t lastMask;
  bool hasApplied;
  std::vector<uint8_t> basePixels;
};

ScriptsProcessFn g_origScriptsProcess = nullptr;

CarListBoardState g_carListBoards[3] = {
    {"carlist_ind", "carlist_ind", VAR_IDX_PORTLAND_CARS, 6, kPortlandEntries,
     sizeof(kPortlandEntries) / sizeof(kPortlandEntries[0]), nullptr, 0, false,
     {}},
    {"carlist_com", "carlist_com", VAR_IDX_STAUNTON_CARS, 5, kStauntonEntries,
     sizeof(kStauntonEntries) / sizeof(kStauntonEntries[0]), nullptr, 0, false,
     {}},
    {"importexp", "carlist_sub_128", VAR_IDX_SHORESIDE_CARS, 6,
     kShoresideEntries,
     sizeof(kShoresideEntries) / sizeof(kShoresideEntries[0]), nullptr, 0,
     false, {}},
};

RwTexture *FindLoadedTextureNoRef(const char *txdName, const char *texName) {
  auto findSlot = reinterpret_cast<TxdFindSlotFn>(ADDR_TXD_FIND_SLOT);
  const int32_t slot = findSlot(txdName);
  if (slot < 0)
    return nullptr;

  const auto *pool = *reinterpret_cast<TxdPool *const *>(ADDR_TXD_POOL_PTR);
  if (!pool || !pool->objects || !pool->flags || slot >= pool->size)
    return nullptr;
  if ((pool->flags[slot] & 0x80u) != 0)
    return nullptr;

  auto *txd = *reinterpret_cast<RwTexDictionary *const *>(pool->objects +
                                                          slot * 0x1Cu);
  if (!txd)
    return nullptr;

  RwLLLink *sentinel = &txd->texturesInDict;
  for (RwLLLink *link = sentinel->next; link && link != sentinel;
       link = link->next) {
    auto *tex =
        reinterpret_cast<RwTexture *>(reinterpret_cast<uint8_t *>(link) - 0x08);
    if (_stricmp(tex->name, texName) == 0) {
      return tex;
    }
  }
  return nullptr;
}

void DrawRedInkStrike(uint8_t *bgra, int stride, int width, int height,
                      float cx, float cy, float halfW, int seed) {
  const float xStart = cx - halfW;
  const float xEnd = cx + halfW;
  const float span = xEnd - xStart;
  if (span <= 1.0f)
    return;

  const float tilt = ((seed & 1) == 0) ? -3.5f : 3.0f;
  const float phase = static_cast<float>(seed) * 1.7f;
  const float baseHalfThick = 4.6f;

  const int minX =
      std::max(0, static_cast<int>(std::floor(xStart - baseHalfThick - 2.0f)));
  const int maxX = std::min(
      width - 1, static_cast<int>(std::ceil(xEnd + baseHalfThick + 2.0f)));
  const int minY = std::max(
      0, static_cast<int>(
             std::floor(cy - std::fabs(tilt) - baseHalfThick - 4.0f)));
  const int maxY = std::min(
      height - 1,
      static_cast<int>(std::ceil(cy + std::fabs(tilt) + baseHalfThick + 4.0f)));

  for (int x = minX; x <= maxX; ++x) {
    const float t = (static_cast<float>(x) - xStart) / span;
    if (t < -0.02f || t > 1.02f)
      continue;
    const float tc = (t < 0.0f) ? 0.0f : ((t > 1.0f) ? 1.0f : t);

    // Organic felt-marker / paint-brush taper at start and end of stroke
    float taper = 1.0f;
    if (tc < 0.08f) {
      taper = 0.35f + 0.65f * (tc / 0.08f);
    } else if (tc > 0.92f) {
      taper = 0.35f + 0.65f * ((1.0f - tc) / 0.08f);
    }
    const float wobble = std::sin(tc * 9.5f + phase) * 1.35f +
                         std::cos(tc * 19.0f - phase) * 0.45f;
    const float lineY = cy + (tc - 0.5f) * 2.0f * tilt + wobble;
    const float halfT =
        baseHalfThick * taper * (0.90f + 0.14f * std::sin(tc * 14.0f + phase));

    for (int y = minY; y <= maxY; ++y) {
      const float dy = std::fabs(static_cast<float>(y) - lineY);
      if (dy > halfT + 1.5f)
        continue;

      float edgeCov = 1.0f;
      if (dy > halfT - 0.5f) {
        edgeCov = 1.0f - (dy - (halfT - 0.5f)) / 2.0f;
        if (edgeCov < 0.0f)
          edgeCov = 0.0f;
        if (edgeCov > 1.0f)
          edgeCov = 1.0f;
      }

      float endCov = 1.0f;
      if (t < 0.0f)
        endCov = 1.0f + t / 0.02f;
      else if (t > 1.0f)
        endCov = 1.0f - (t - 1.0f) / 0.02f;
      if (endCov < 0.0f)
        endCov = 0.0f;

      const float alpha = 0.90f * edgeCov * endCov;
      const float invA = 1.0f - alpha;

      // Rich crimson ink (slightly darker along stroke edges)
      const float inkR = (dy > halfT * 0.65f) ? 148.0f : 186.0f;
      const float inkG = 16.0f;
      const float inkB = 18.0f;

      uint8_t *p = bgra + y * stride + x * 4;
      p[0] = static_cast<uint8_t>(p[0] * invA + inkB * alpha);
      p[1] = static_cast<uint8_t>(p[1] * invA + inkG * alpha);
      p[2] = static_cast<uint8_t>(p[2] * invA + inkR * alpha);
      p[3] = 255;
    }
  }
}

void UpdateCarListBoards() {
  const auto *scriptSpace =
      reinterpret_cast<const int32_t *>(ADDR_SCRIPT_SPACE);
  auto rasterLock = reinterpret_cast<RwRasterLockFn>(ADDR_RW_RASTER_LOCK);
  auto rasterUnlock = reinterpret_cast<RwRasterUnlockFn>(ADDR_RW_RASTER_UNLOCK);

  for (auto &board : g_carListBoards) {
    RwTexture *tex = FindLoadedTextureNoRef(board.txdName, board.texName);
    if (!tex || !tex->raster) {
      board.lastRaster = nullptr;
      board.hasApplied = false;
      continue;
    }

    RwRaster *raster = tex->raster;
    if (raster->width != 512 || raster->height != 512 || raster->depth != 32) {
      continue;
    }

    const uint32_t mask = static_cast<uint32_t>(scriptSpace[board.varIdx]);

    if (raster != board.lastRaster) {
      uint8_t *src = rasterLock(raster, 0, 2); // rwRASTERLOCKREAD
      if (!src)
        continue;
      const int stride = (raster->stride > 0) ? raster->stride : 512 * 4;
      board.basePixels.resize(512 * 512 * 4);
      for (int y = 0; y < 512; ++y) {
        std::memcpy(board.basePixels.data() + y * 512 * 4, src + y * stride,
                    512 * 4);
      }
      rasterUnlock(raster);
      board.lastRaster = raster;
      board.hasApplied = false;
    }

    if (board.hasApplied && mask == board.lastMask) {
      continue;
    }

    uint8_t *dst = rasterLock(raster, 0, 1); // rwRASTERLOCKWRITE
    if (!dst)
      continue;
    const int stride = (raster->stride > 0) ? raster->stride : 512 * 4;
    for (int y = 0; y < 512; ++y) {
      std::memcpy(dst + y * stride, board.basePixels.data() + y * 512 * 4,
                  512 * 4);
    }

    if (mask != 0) {
      const float padTop = 44.0f;
      const float usableH = 512.0f - 88.0f;
      const float stepY = usableH / static_cast<float>(board.rows);
      for (size_t i = 0; i < board.entryCount; ++i) {
        const auto &e = board.entries[i];
        if ((mask & e.bitMask) == 0)
          continue;
        const float cx = (e.col == 0) ? 132.0f : 380.0f;
        const float cy = padTop + (static_cast<float>(e.row) + 0.5f) * stepY;
        DrawRedInkStrike(dst, stride, 512, 512, cx, cy, e.halfW,
                         static_cast<int>(i) * 7 + board.varIdx);
      }
    }

    rasterUnlock(raster);
    board.lastMask = mask;
    board.hasApplied = true;
  }
}

void __cdecl HookedScriptsProcess() {
  if (g_origScriptsProcess) {
    g_origScriptsProcess();
  }

  const bool paused = (*reinterpret_cast<const uint8_t *>(ADDR_MENU_ACTIVE) != 0) ||
                      (*reinterpret_cast<const uint8_t *>(ADDR_USER_PAUSE) != 0) ||
                      (*reinterpret_cast<const uint8_t *>(ADDR_CODE_PAUSE) != 0);
  if (paused) {
    return;
  }

  UpdateCarListBoards();
}

void InstallHook() {
  const auto *callSite =
      reinterpret_cast<const uint8_t *>(ADDR_CALL_SCRIPTS_PROCESS);
  if (callSite[0] != 0xE8)
    return;

  const int32_t rel = *reinterpret_cast<const int32_t *>(callSite + 1);
  g_origScriptsProcess = reinterpret_cast<ScriptsProcessFn>(
      ADDR_CALL_SCRIPTS_PROCESS + 5 + rel);

  DWORD oldProt = 0;
  if (VirtualProtect(reinterpret_cast<void *>(ADDR_CALL_SCRIPTS_PROCESS), 5,
                     PAGE_EXECUTE_READWRITE, &oldProt)) {
    const int32_t newRel =
        static_cast<int32_t>(reinterpret_cast<uintptr_t>(&HookedScriptsProcess) -
                             (ADDR_CALL_SCRIPTS_PROCESS + 5));
    *reinterpret_cast<int32_t *>(ADDR_CALL_SCRIPTS_PROCESS + 1) = newRel;
    VirtualProtect(reinterpret_cast<void *>(ADDR_CALL_SCRIPTS_PROCESS), 5,
                   oldProt, &oldProt);
  }
}

} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD reason, LPVOID /*reserved*/) {
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    InstallHook();
  }
  return TRUE;
}
