import { LogoMark } from "./LogoMark";

export function AuthFrame({ title, sub, children }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh flex flex-col safe-top" style={{ background: "radial-gradient(120% 60% at 50% -10%, color-mix(in srgb, var(--brand) 28%, transparent), transparent 60%), var(--bg)" }}>
      <div className="flex-1 flex flex-col justify-center px-5 py-10 mx-auto w-full max-w-md">
        <div className="flex items-center gap-3 mb-8">
          <LogoMark size={44} />
          <div>
            <div className="font-extrabold tracking-[0.16em] text-lg">WORKMATE</div>
            <div className="text-xs text-muted">Private time clock & paycheck tracker</div>
          </div>
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {sub && <div className="text-sm text-muted mt-1">{sub}</div>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
