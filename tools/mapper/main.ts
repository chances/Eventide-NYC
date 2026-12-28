import { App, staticFiles } from "fresh";
import type { MapperState } from "./utils/state.ts";

export const app = new App<MapperState>()
  .use(staticFiles())
  .fsRoutes();
