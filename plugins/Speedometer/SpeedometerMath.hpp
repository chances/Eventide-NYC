#pragma once
#include <cmath>
#include <cstdint>

// Pure speedometer logic: no windows.h, no game types. Screen y grows downward.
namespace speedo {

struct Point {
  float x, y;
};

struct Box {
  float left, top, right, bottom;
};

struct Quad {
  Point bottomLeft, bottomRight, topLeft, topRight;
};

struct Layout {
  Box dial, sign, engine;
  Point readout;
};

enum class Lamp { Off, Amber, RedOn, RedDim };
enum class SignState { Hidden, Plain, FlashRed };

constexpr float kNeedleMaxMph = 160.0f;
constexpr float kNeedleSweepDeg = 270.0f; // -135 .. +135, clockwise from up
constexpr float kPi = 3.14159265358979f;

// Needle angle in degrees, clockwise from straight up. Speeds outside 0..160
// (including NaN) pin to the matching end of the sweep.
inline float NeedleDegrees(float mph) {
  if (!(mph > 0.0f))
    return -135.0f;
  if (mph >= kNeedleMaxMph)
    return 135.0f;
  return (mph / kNeedleMaxMph) * kNeedleSweepDeg - 135.0f;
}

// Frame-rate independent ease toward target with a 100 ms time constant.
// A non-finite target yields 0; a non-finite shown value snaps to target.
inline float SmoothMph(float shown, float target, uint32_t dtMs) {
  if (!std::isfinite(target))
    return 0.0f;
  if (!std::isfinite(shown))
    return target;
  const float k = 1.0f - std::exp(-static_cast<float>(dtMs) / 100.0f);
  return shown + (target - shown) * k;
}

// Corners of an axis-aligned box rotated clockwise (screen space) about its centre.
inline Quad RotatedQuad(const Box &box, float degreesCw) {
  const float cx = (box.left + box.right) * 0.5f;
  const float cy = (box.top + box.bottom) * 0.5f;
  const float rad = degreesCw * kPi / 180.0f;
  const float c = std::cos(rad);
  const float s = std::sin(rad);
  auto rot = [&](float x, float y) -> Point {
    const float dx = x - cx;
    const float dy = y - cy;
    return Point{cx + dx * c - dy * s, cy + dx * s + dy * c};
  };
  return Quad{rot(box.left, box.bottom), rot(box.right, box.bottom),
              rot(box.left, box.top), rot(box.right, box.top)};
}

// Engine lamp inside the dial. NaN health is Off (every comparison is false).
inline Lamp EngineLamp(float health, uint32_t nowMs) {
  if (health < 250.0f)
    return (nowMs % 500u) < 250u ? Lamp::RedOn : Lamp::RedDim;
  if (health < 500.0f)
    return Lamp::Amber;
  return Lamp::Off;
}

// Speed limit sign state. The sign flashes only when tickets can happen:
// above the posted limit (two stages, the second above the ticket speed).
// A NaN speed counts as not speeding.
inline SignState SpeedSign(int32_t postedMph, float ticketMph, bool ticketsActive,
                           float mph, uint32_t nowMs) {
  if (postedMph <= 0)
    return SignState::Hidden;
  if (!ticketsActive || !(mph > static_cast<float>(postedMph)))
    return SignState::Plain;
  if (mph > ticketMph)
    return (nowMs % 333u) < 166u ? SignState::FlashRed : SignState::Plain;
  return (nowMs % 1000u) < 500u ? SignState::FlashRed : SignState::Plain;
}

// Cluster geometry at any resolution. One unit u = screenH / 448 on both axes.
// 24u from the right edge, 60u from the bottom: the vehicle and zone names
// (screenH-55u, screenH-30u) print above the dial rather than across it.
inline Layout ComputeLayout(int32_t screenW, int32_t screenH) {
  const float u = static_cast<float>(screenH) / 448.0f;
  const float right = static_cast<float>(screenW) - 24.0f * u;
  const float bottom = static_cast<float>(screenH) - 60.0f * u;

  Layout l{};
  l.dial = Box{right - 96.0f * u, bottom - 96.0f * u, right, bottom};

  const float signRight = l.dial.left - 8.0f * u;
  l.sign = Box{signRight - 40.0f * u, bottom - 40.0f * u, signRight, bottom};

  const float cx = (l.dial.left + l.dial.right) * 0.5f;
  const float cy = (l.dial.top + l.dial.bottom) * 0.5f;
  l.readout = Point{cx, cy + 23.0f * u};

  const float ey = cy + 35.0f * u;
  l.engine = Box{cx - 8.0f * u, ey - 8.0f * u, cx + 8.0f * u, ey + 8.0f * u};
  return l;
}

// Cars only (class 0). The Dodo (126) and Maverick (152) have no cluster.
inline bool IsClusterVehicle(uint32_t vehicleClass, int16_t model) {
  return vehicleClass == 0 && model != 126 && model != 152;
}

} // namespace speedo
