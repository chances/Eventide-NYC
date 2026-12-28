interface StatusBadgeProps {
  tone?: "ok" | "warn" | "err" | "info" | "muted";
  label: string;
}

const TONE_CLASS: Record<NonNullable<StatusBadgeProps["tone"]>, string> = {
  ok: "bg-[#3fb950]/15 text-[#3fb950] border-[#3fb950]/40",
  warn: "bg-[#d29922]/15 text-[#d29922] border-[#d29922]/40",
  err: "bg-[#f85149]/15 text-[#f85149] border-[#f85149]/40",
  info: "bg-[#38bdf8]/15 text-[#38bdf8] border-[#38bdf8]/40",
  muted: "bg-[#27313f]/50 text-[#9aa7b8] border-[#394658]/60",
};

export function StatusBadge({ tone = "muted", label }: StatusBadgeProps) {
  return (
    <span
      class={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium mono ${
        TONE_CLASS[tone]
      }`}
    >
      {label}
    </span>
  );
}
