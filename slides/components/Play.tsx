"use client";
// What a slide's self-playing parts (the chat) need from the stage showing them: whether to play,
// the slide's step, and a way to say the play has finished. Only the audience stage plays; the
// presenter's views show the finished state.
import { createContext } from "react";

export interface Play {
  play: boolean;
  step: number;
  done: () => void;
}

export const PlayCtx = createContext<Play>({ play: false, step: 1, done: () => {} });
