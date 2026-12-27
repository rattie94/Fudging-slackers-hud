# Changelog

## 1.0.3
- Route eligible race intelligence alerts (attacks, breakaways, chase/catch, threats, performance fading, ladder rival alerts, and high-priority tactical calls) through the unified host `alert:emit` HUD banner with priority, category, rider name, confidence, expiry, deduplication, and stale-data suppression while keeping Voice Coach announcements and audio ducking separate and unduplicated.

## 1.0.2
- Removed same-tick `speechSynthesis.cancel()` + `speak()` race; stuck-queue recovery now waits 75ms for Chromium cancel IPC to settle before submitting replacement utterance.

## 1.0.1
- Fixed Voice Coach speech playback sequencing so `speechSynthesis.speak()` runs concurrently with audio ducking instead of awaiting PowerShell WASAPI roundtrip.
- Added `voiceschanged` voice-list refresh, stuck-queue recovery, `onstart`/`onend`/`onerror` diagnostics, and delayed-duck restoration protection.

## 1.0.0
- Initial release of Universal Race Assistant (8-tab UI, Voice Coach, Windows Music Coexistence, Ladder JSON/CSV import, and persistent settings).
