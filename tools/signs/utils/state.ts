import { createDefine } from "fresh";

export interface SignsState {
  requestId?: string;
}

export const define = createDefine<SignsState>();
