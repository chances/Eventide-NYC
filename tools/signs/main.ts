import { App, staticFiles } from "fresh";
import type { SignsState } from "./utils/state.ts";

export const app = new App<SignsState>()
  .use(staticFiles())
  .fsRoutes();
