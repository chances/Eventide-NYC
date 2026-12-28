import { createDefine } from "fresh";

export interface MapperState {
  requestId?: string;
}

export const define = createDefine<MapperState>();
