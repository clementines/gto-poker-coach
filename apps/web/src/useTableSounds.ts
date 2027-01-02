import { useEffect, useRef, useState } from "react";
import { playTableSounds, unlockTableAudio } from "./tableAudio";
import { handSoundView, soundsForHandUpdate, type HandSoundView, type TableSound } from "./tableSoundEvents";

export function useUnlockTableAudio(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const unlock = () => {
      void unlockTableAudio();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [enabled]);
}

export function useTableSounds(
  enabled: boolean,
  sourceKey: string,
  hand: {
    handId: number;
    hero: 0 | 1;
    street: string;
    board: string[];
    players: Array<{ hole: [string, string] | null }>;
    log: Array<{ street: string; action: { type: string } }>;
    result: unknown;
  } | null,
): TableSound[] {
  const baseline = useRef<{ sourceKey: string; view: HandSoundView | null } | null>(null);
  const playChain = useRef(Promise.resolve());
  const [played, setPlayed] = useState<TableSound[]>([]);

  useEffect(() => {
    if (!enabled) {
      baseline.current = null;
      setPlayed([]);
      return;
    }

    const view = handSoundView(hand);
    const previous = baseline.current;
    if (!previous || previous.sourceKey !== sourceKey) {
      baseline.current = { sourceKey, view };
      return;
    }

    baseline.current = { sourceKey, view };
    const events = soundsForHandUpdate(previous.view, view);
    if (!events.length) return;

    playChain.current = playChain.current
      .then(() => playTableSounds(events))
      .then((fired) => {
        if (!fired.length) return;
        setPlayed((current) => [...current, ...fired].slice(-48));
      })
      .catch(() => {
        // Keep the table playable if audio playback fails.
      });
  }, [enabled, sourceKey, hand]);

  return played;
}
