# Workout Interval & Power Announcer Mod Plan

## Overview
Create a new mod that announces workout intervals and power information during Zwift rides using the existing voice alert system.

## Mod Manifest Structure
Based on existing mods, the manifest should include:
- manifestVersion: 1
- id: "workout-interval-power"
- panelId: "workout" 
- name: "Workout Interval & Power Announcer"
- version: "1.0.0"
- author: "Fudging Slackers"
- description: "Announces workout intervals and power information via voice alerts during Zwift rides."
- category: "Training & Coaching"
- commands array with voice-enabled alerts for:
  - Interval start announcements
  - Power level alerts
  - Power zone alerts

## Implementation Approach

### 1. Core Functionality
The mod will need to:
- Monitor workout intervals from telemetry data
- Extract power information from the telemetry
- Trigger voice alerts based on configurable thresholds or events
- Integrate with existing voice alert system

### 2. Integration Points
- Use existing `speakTacticalCallout` function for voice announcements
- Access telemetry data through ChaseTelemetry interface
- Follow same pattern as other mods in modRegistry.ts
- Integrate with the existing UI components and settings

### 3. Voice Alert Content
- Interval start: "Interval started - {duration} minutes"
- Power level: "Current power is {power} watts"
- Power zone: "You are in power zone {zone}"

## Technical Implementation Details

### Data Sources
The mod will access data from:
- `telemetry.tactical?.normalizedPowerW` for current power
- `telemetry.tactical?.wkg` for weight-adjusted power
- `telemetry.tactical?.activeAlerts` for workout events
- `telemetry.config.powerW` for target power

### Voice Alert System Integration
The mod will:
- Use the existing `useVoiceTacticalCallouts` hook pattern
- Respect the global `voiceCallouts` preference setting
- Implement deduplication to avoid spamming alerts
- Follow same alert timing patterns as existing tactical alerts

### Power Zone Detection
Based on the existing POWER_ZONES definition in PowerZonesWindow.tsx:
- Z1 (0-59%): Recovery
- Z2 (60-75%): Endurance  
- Z3 (76-89%): Tempo
- Z4 (90-104%): Threshold
- Z5 (105-118%): VO2 MAX
- Z6 (119-150%): Anaerobic
- Z7 (151%+): Neuromuscular

## Files to Create/Modify
1. `plans/workout-interval-power-mod-plan.md` - This plan document
2. A new component file for the workout mod functionality: `client/src/components/WorkoutIntervalPowerWindow.tsx`
3. Integration with existing mod system in `modRegistry.ts` (if needed)
4. Update to FudgingSlackersDock.tsx to include the new panel

## Testing Approach
- Verify mod loads correctly in the system
- Test voice alerts are triggered appropriately
- Ensure integration with existing voice callout settings
- Validate telemetry data access patterns
- Test that alerts don't spam and respect deduplication logic

## Architecture Diagram
```
[ChaseTelemetry] → [WorkoutIntervalPowerWindow] → [Voice Alerts]
    ↑                    ↑
    |                    |
[Mod Registry] ← [FudgingSlackersDock] ← [UI Controls]
```

## Future Enhancements
- Configurable alert intervals
- Customizable voice messages
- Integration with workout plan data
- Heart rate alerts (if available)