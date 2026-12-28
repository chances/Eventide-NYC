#pragma once
#include <cstdint>

// Contract between TrafficLaw.asi (provider) and Speedometer.asi (consumer).
// The consumer resolves the export with GetProcAddress on TrafficLaw.asi and
// treats a missing module or export as "no speed limit".
struct EventideSpeedLimit {
  int32_t postedMph;     // 25, 40, 50, 55 or 65
  float ticketMph;       // speed above which a ticket can be issued
  int32_t ticketsActive; // 0 or 1
};

// Returns 0 when the player is not driving or is off-road.
using EventideGetSpeedLimitFn = int32_t(__cdecl *)(EventideSpeedLimit *out);
