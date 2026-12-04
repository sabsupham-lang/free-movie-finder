"use client";
// Loads the signed-in user's own records (RLS guarantees nothing else is
// returned), keeps them fresh, and performs clock actions.
//
// Reliability rules:
//  * A punch is only shown as saved after the server confirms it.
//  * Each punch carries a request id. If the network drops mid-request, the
//    pending punch (with the same id) is kept on this device and can be
//    retried safely: the server recognises the id and never double-punches.
//  * Data shown after a failed refresh is marked as not synced.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSupabase } from "./ConfigProvider";
import type { PaySettings, Profile, Shift, PayPeriodRow, PaycheckRow } from "@/lib/types";
import { friendlyError, isNetworkError } from "@/lib/errors";

export type PunchAction = "clock_in" | "clock_out" | "start_break" | "end_break";

export interface PendingPunch {
  action: PunchAction;
  requestId: string;
  tappedAt: number;
  attempts: number;
  lastError?: string;
}

interface WorkDataValue {
  userId: string;
  email: string;
  profile: Profile | null;
  settings: PaySettings | null;
  shifts: Shift[]; // newest first
  activeShift: Shift | null;
  periods: PayPeriodRow[];
  paychecks: PaycheckRow[];
  status: "loading" | "ready" | "error";
  error: string | null;
  lastSyncedAt: number | null;
  syncFailed: boolean;
  online: boolean;
  serverOffsetMs: number;
  pending: PendingPunch | null;
  busy: boolean;
  reload: () => Promise<void>;
  punch: (action: PunchAction, notes?: string) => Promise<{ ok: boolean; message?: string }>;
  retryPending: () => Promise<{ ok: boolean; message?: string }>;
  discardPending: () => void;
  saveSettings: (patch: Partial<PaySettings>) => Promise<void>;
  saveProfileName: (name: string) => Promise<void>;
}

const Ctx = createContext<WorkDataValue | null>(null);

export function useWork(): WorkDataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWork outside WorkDataProvider");
  return v;
}

const pendingKey = (uid: string) => `wm-pending-punch:${uid}`;

function newRequestId(): string {
  return crypto.randomUUID();
}

export function WorkDataProvider({ userId, email, children }: { userId: string; email: string; children: React.ReactNode }) {
  const sb = useSupabase();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<PaySettings | null>(null);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [periods, setPeriods] = useState<PayPeriodRow[]>([]);
  const [paychecks, setPaychecks] = useState<PaycheckRow[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncFailed, setSyncFailed] = useState(false);
  const [online, setOnline] = useState(true);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [pending, setPending] = useState<PendingPunch | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = useRef<Promise<void> | null>(null);

  // Restore a punch that was interrupted on this device.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(pendingKey(userId));
      if (raw) setPending(JSON.parse(raw));
    } catch {}
  }, [userId]);

  const persistPending = useCallback(
    (p: PendingPunch | null) => {
      setPending(p);
      try {
        if (p) localStorage.setItem(pendingKey(userId), JSON.stringify(p));
        else localStorage.removeItem(pendingKey(userId));
      } catch {}
    },
    [userId],
  );

  const load = useCallback(async () => {
    if (loading.current) return loading.current;
    const run = (async () => {
      try {
        const t0 = Date.now();
        const nowRes = await sb.rpc("server_now");
        const t1 = Date.now();
        if (nowRes.error) throw nowRes.error;
        setServerOffsetMs(new Date(nowRes.data as string).getTime() - (t0 + t1) / 2);

        const [p, s, pp, pc] = await Promise.all([
          sb.from("profiles").select("id, display_name, is_owner").single(),
          sb.from("pay_settings").select("*").single(),
          sb.from("pay_periods").select("*").order("start_date", { ascending: false }),
          sb.from("paychecks").select("*"),
        ]);
        for (const r of [p, s, pp, pc]) if (r.error) throw r.error;

        // Page through all shifts (PostgREST caps responses at 1000 rows).
        const all: Shift[] = [];
        for (let from = 0; ; from += 1000) {
          const r = await sb
            .from("shifts")
            .select("*, breaks(id, shift_id, started_at, ended_at, is_paid)")
            .order("started_at", { ascending: false })
            .range(from, from + 999);
          if (r.error) throw r.error;
          all.push(...((r.data ?? []) as Shift[]));
          if (!r.data || r.data.length < 1000) break;
        }
        for (const sh of all) sh.breaks?.sort((a, b) => a.started_at.localeCompare(b.started_at));

        setProfile(p.data as Profile);
        setSettings(s.data as PaySettings);
        setPeriods((pp.data ?? []) as PayPeriodRow[]);
        setPaychecks((pc.data ?? []) as PaycheckRow[]);
        setShifts(all);
        setLastSyncedAt(Date.now());
        setSyncFailed(false);
        setError(null);
        setStatus("ready");
        try {
          const theme = (s.data as PaySettings).theme;
          localStorage.setItem("wm-theme", theme);
          document.documentElement.dataset.theme = theme === "light" ? "light" : "";
        } catch {}
      } catch (e) {
        setSyncFailed(true);
        setError(friendlyError(e));
        setStatus((st) => (st === "loading" ? "error" : st));
        if (/session expired/i.test(friendlyError(e))) window.location.href = "/login";
      } finally {
        loading.current = null;
      }
    })();
    loading.current = run;
    return run;
  }, [sb]);

  useEffect(() => {
    load();
    const onVis = () => document.visibilityState === "visible" && load();
    const onOnline = () => {
      setOnline(true);
      load();
    };
    const onOffline = () => setOnline(false);
    setOnline(navigator.onLine);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const id = setInterval(() => document.visibilityState === "visible" && load(), 60000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(id);
    };
  }, [load]);

  const send = useCallback(
    async (p: PendingPunch, notes?: string): Promise<{ ok: boolean; message?: string }> => {
      setBusy(true);
      try {
        const args: Record<string, unknown> = { p_request_id: p.requestId };
        if (p.action === "clock_in" && notes) args.p_notes = notes;
        const { error } = await sb.rpc(p.action, args);
        if (error) throw error;
        persistPending(null);
        await load();
        return { ok: true };
      } catch (e) {
        if (isNetworkError(e) || !navigator.onLine) {
          const kept = { ...p, attempts: p.attempts + 1, lastError: "No connection — not saved yet" };
          persistPending(kept);
          return { ok: false, message: "No connection. This punch is NOT saved yet — retry when you're back online." };
        }
        // A definite answer from the server (e.g. already clocked in): drop the pending punch.
        persistPending(null);
        await load();
        return { ok: false, message: friendlyError(e) };
      } finally {
        setBusy(false);
      }
    },
    [sb, load, persistPending],
  );

  const punch = useCallback(
    async (action: PunchAction, notes?: string) => {
      if (busy) return { ok: false, message: "Working…" };
      if (pending) return { ok: false, message: "Resolve the unconfirmed punch first." };
      const p: PendingPunch = { action, requestId: newRequestId(), tappedAt: Date.now(), attempts: 1 };
      persistPending(p);
      return send(p, notes);
    },
    [busy, pending, persistPending, send],
  );

  const retryPending = useCallback(async () => {
    if (!pending) return { ok: true };
    return send({ ...pending, attempts: pending.attempts + 1 });
  }, [pending, send]);

  const discardPending = useCallback(() => persistPending(null), [persistPending]);

  const saveSettings = useCallback(
    async (patch: Partial<PaySettings>) => {
      const { data, error } = await sb.from("pay_settings").update(patch).eq("user_id", userId).select("*").single();
      if (error) throw new Error(friendlyError(error));
      setSettings(data as PaySettings);
      if (patch.theme) {
        localStorage.setItem("wm-theme", patch.theme);
        document.documentElement.dataset.theme = patch.theme === "light" ? "light" : "";
      }
    },
    [sb, userId],
  );

  const saveProfileName = useCallback(
    async (name: string) => {
      const { data, error } = await sb.from("profiles").update({ display_name: name }).eq("id", userId).select("id, display_name, is_owner").single();
      if (error) throw new Error(friendlyError(error));
      setProfile(data as Profile);
    },
    [sb, userId],
  );

  const activeShift = useMemo(() => shifts.find((s) => !s.ended_at) ?? null, [shifts]);

  const value: WorkDataValue = {
    userId,
    email,
    profile,
    settings,
    shifts,
    activeShift,
    periods,
    paychecks,
    status,
    error,
    lastSyncedAt,
    syncFailed,
    online,
    serverOffsetMs,
    pending,
    busy,
    reload: load,
    punch,
    retryPending,
    discardPending,
    saveSettings,
    saveProfileName,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
