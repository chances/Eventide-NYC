#include <cassert>
#include <cmath>
#include <cstdio>

#include "../Radio/PortlandBuildings.hpp"
#include "../Radio/RadioTunnelMath.hpp"
#include "../Speedometer/SpeedometerMath.hpp"
#include "../WeaponSprint/WeaponSprintMath.hpp"

int main() {
  // 1. PortlandBuildings AABB sanity
  for (const auto &b : kPortlandBuildings) {
    assert(std::isfinite(b.x1) && std::isfinite(b.x2));
    assert(std::isfinite(b.y1) && std::isfinite(b.y2));
    assert(std::isfinite(b.z1) && std::isfinite(b.z2));
    assert(b.x1 <= b.x2);
    assert(b.y1 <= b.y2);
    assert(b.z1 <= b.z2);
  }

  // 2. RadioTunnelMath underground/tunnel propagation
  assert(ComputeUndergroundDepth(0.0f, 0.0f, 20.0f, true) == 0.0f);
  assert(ComputeUndergroundDepth(0.0f, 0.0f, -20.0f, false) == 1.0f);
  const float stauntonMid = ComputeUndergroundDepth(404.47f, -201.84f, -21.0f, true);
  assert(stauntonMid > 0.1f && stauntonMid <= 1.0f);
  const float eastShoreside = ComputeUndergroundDepth(-395.0f, 585.0f, 132.0f, true);
  assert(std::fabs(eastShoreside - kTunnelKnee) < 1e-4f);
  const float westShoreside = ComputeUndergroundDepth(-713.48f, 867.24f, 138.84f, true);
  assert(std::fabs(westShoreside - kTunnelKnee) < 1e-4f);

  // 3. WeaponSprintMath exponential sprint ramp
  assert(ComputeSprintMult(0.0f) == 1.0f);
  assert(ComputeSprintMult(RAMP_DELAY_S) == 1.0f);
  const float mid = ComputeSprintMult(RAMP_DELAY_S + 1.5f);
  assert(mid > 1.0f && mid < MAX_SPEED_MULT);
  assert(std::fabs(ComputeSprintMult(MAX_SPRINT_TIME_S) - MAX_SPEED_MULT) < 1e-4f);
  assert(ComputeSprintMult(10.0f) == MAX_SPEED_MULT);

  // 4. SpeedometerMath dial, lamp, sign, layout, and cluster gating
  using namespace speedo;
  assert(NeedleDegrees(0.0f) == -135.0f);
  assert(NeedleDegrees(80.0f) == 0.0f);
  assert(NeedleDegrees(160.0f) == 135.0f);
  assert(NeedleDegrees(400.0f) == 135.0f);
  assert(NeedleDegrees(-5.0f) == -135.0f);
  assert(NeedleDegrees(NAN) == -135.0f);
  assert(SmoothMph(NAN, 50.0f, 16) == 50.0f);
  assert(SmoothMph(50.0f, NAN, 16) == 0.0f);

  const Quad q = RotatedQuad(Box{0, 0, 10, 10}, 90.0f);
  // 90 deg clockwise: the texture's top-left corner lands at screen top-right
  assert(std::fabs(q.topLeft.x - 10.0f) < 1e-3f && std::fabs(q.topLeft.y) < 1e-3f);
  assert(std::fabs(q.bottomLeft.x) < 1e-3f && std::fabs(q.bottomLeft.y) < 1e-3f);

  assert(EngineLamp(1000.0f, 0) == Lamp::Off);
  assert(EngineLamp(500.0f, 0) == Lamp::Off);
  assert(EngineLamp(499.0f, 0) == Lamp::Amber);
  assert(EngineLamp(250.0f, 0) == Lamp::Amber);
  assert(EngineLamp(249.0f, 0) == Lamp::RedOn);
  assert(EngineLamp(249.0f, 300) == Lamp::RedDim);
  assert(EngineLamp(NAN, 0) == Lamp::Off);

  assert(SpeedSign(0, 48, true, 90, 0) == SignState::Hidden);
  assert(SpeedSign(40, 48, false, 90, 0) == SignState::Plain);
  assert(SpeedSign(40, 48, true, 40, 0) == SignState::Plain);
  assert(SpeedSign(40, 48, true, 44, 0) == SignState::FlashRed);
  assert(SpeedSign(40, 48, true, 44, 600) == SignState::Plain);
  assert(SpeedSign(40, 48, true, 60, 200) == SignState::Plain);
  assert(SpeedSign(40, 48, true, 60, 340) == SignState::FlashRed);

  const Layout l = ComputeLayout(2560, 1080);
  assert(std::fabs((l.dial.right - l.dial.left) - (l.dial.bottom - l.dial.top)) < 1e-3f);
  assert(l.dial.right < 2560.0f && l.dial.bottom < 1080.0f);
  assert(l.sign.right < l.dial.left);
  // Bottom margin is 60u (u = screenH / 448), so vehicle and zone names
  // printed at screenH-55u and screenH-30u stay clear of the cluster.
  {
    const float u1080 = 1080.0f / 448.0f;
    assert(std::fabs(l.dial.bottom - (1080.0f - 60.0f * u1080)) < 1e-3f);
    assert(std::fabs(l.sign.bottom - l.dial.bottom) < 1e-3f);
    const Layout l448 = ComputeLayout(640, 448);
    assert(std::fabs(l448.dial.bottom - 388.0f) < 1e-3f);
    assert(std::fabs(l448.dial.right - 616.0f) < 1e-3f);
  }

  assert(IsClusterVehicle(0, 90));
  assert(!IsClusterVehicle(0, 126));
  assert(!IsClusterVehicle(0, 152));
  assert(!IsClusterVehicle(1, 120));

  std::printf("All C++ host unit tests passed.\n");
  return 0;
}
