"use client";
import Link from "next/link";
import { useWork } from "@/components/WorkData";
import { ClockCard } from "@/components/ClockCard";
import { Card, Empty, PageTitle } from "@/components/ui";
import { useNow } from "@/lib/useNow";
import { shiftBasePay, shiftPaidSeconds } from "@/lib/engine";
import { formatHM, formatMoney } from "@/lib/money";
import { formatTime, today, localDateOf } from "@/lib/periods";

export default function ClockPage() {
  const w = useWork();
  const s = w.settings!;
  const now = useNow(w.serverOffsetMs, 1000);
  const t = today(s.time_zone, now);
  const todays = w.shifts.filter((sh) => localDateOf(new Date(sh.started_at).getTime(), s.time_zone) === t || !sh.ended_at);

  return (
    <div className="space-y-4 fade-in">
      <PageTitle title="Time clock" sub="One tap to clock in or out. Times come from the server clock." />
      <ClockCard />
      <Card title="Today's shifts">
        {todays.length === 0 ? (
          <Empty title="Nothing yet today" />
        ) : (
          <div className="divide-y divide-line">
            {todays.map((sh) => (
              <div key={sh.id} className="py-2.5 flex justify-between text-sm tnum">
                <span>
                  {formatTime(sh.started_at, s.time_zone)} – {sh.ended_at ? formatTime(sh.ended_at, s.time_zone) : <span className="text-live">now</span>}
                  <span className="text-muted"> · {formatHM(shiftPaidSeconds(sh, now))}</span>
                </span>
                <span className="font-semibold">{formatMoney(shiftBasePay(sh, now), sh.currency)}</span>
              </div>
            ))}
          </div>
        )}
        <Link href="/history" className="block text-center text-sm font-semibold text-live mt-3">
          Fix a mistake or add a missed shift →
        </Link>
      </Card>
      <Card title="How the clock works">
        <ul className="text-sm text-muted space-y-1.5 list-disc pl-5">
          <li>Clock-in and clock-out times are stamped by the server, not your phone, so they stay correct if your phone clock is off.</li>
          <li>The timer is calculated from the saved start time. Locking your phone, closing the app or switching devices doesn&apos;t affect it.</li>
          <li>Your hourly rate is saved with each shift when you clock in. Changing your rate later never changes past shifts.</li>
          <li>{s.unpaid_breaks ? "Unpaid breaks are on: use Start/End break while clocked in." : "Breaks are paid by default. Turn on unpaid breaks in Settings if your job deducts them."}</li>
          <li>A punch is only shown as saved once the server confirms it. If you lose signal, you&apos;ll see a warning and can retry safely.</li>
        </ul>
      </Card>
    </div>
  );
}
