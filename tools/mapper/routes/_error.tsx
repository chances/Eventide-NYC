import { HttpError } from "fresh";
import { define } from "@/utils/state.ts";

export default define.page((ctx) => {
  const err = ctx.error;
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof Error ? err.message : "Unexpected error";

  return (
    <main class="h-screen w-screen flex items-center justify-center bg-[#0b0f14] text-[#e6edf3] p-6">
      <section class="max-w-md w-full border border-[#27313f] rounded bg-[#11161d] p-5">
        <h1 class="text-base font-semibold text-[#f85149] mb-2">
          Mapper Error ({status})
        </h1>
        <p class="text-xs text-[#9aa7b8] mono break-words mb-4">{message}</p>
        <a
          href="/"
          class="inline-block px-3 py-1.5 rounded bg-[#1f2834] border border-[#394658] text-xs hover:bg-[#27313f]"
        >
          Return to Workbench
        </a>
      </section>
    </main>
  );
});
