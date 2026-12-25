import type { GameEvent } from '../types/contracts';

/**
 * Audio engine contract.
 * M1 provides a silent placeholder implementation; M2 replaces internals with
 * zero-asset Web Audio synthesis while keeping this read-only event interface.
 */
export interface ISoundEngine {
  unlock(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  consumeEvents(events: readonly GameEvent[]): void;
  dispose(): void;
}

export class SoundEngine implements ISoundEngine {
  private muted = false;
  private unlocked = false;

  unlock(): void {
    this.unlocked = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  consumeEvents(_events: readonly GameEvent[]): void {
    // M1 silent stub — read-only event sink ready for M2 Web Audio synthesis.
    if (this.muted || !this.unlocked) return;
  }

  dispose(): void {
    this.unlocked = false;
  }
}
