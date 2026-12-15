"use client";

import { useEffect, useState } from "react";

export interface SessionsSyncProps {
  className?: string;
  keyring?: boolean;
}

type Session = {
  id: string;
  current: boolean;
  device: string;
  client: string | null;
  signedIn: number | null;
  lastActive: number | null;
  expires: number;
};

const dates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const stamp = (value: number | null) =>
  value ? dates.format(value) : "Unknown";

export function SessionsSync({
  className = "",
  keyring = false,
}: SessionsSyncProps) {
  const provider = keyring ? "keyring" : "clerk";
  const url = "/auth/keyring/sessions?provider=" + provider;
  const [rows, setRows] = useState<Session[]>([]);
  const [version, refresh] = useState(0);
  const [error, fail] = useState(false);
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const update = () => refresh((v) => v + 1);
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (data.provider !== provider || !data.sessions?.[0]?.current)
          throw Error();
        if (!controller.signal.aborted) {
          setRows(data.sessions);
          fail(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRows([]);
          fail(true);
        }
      });
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    const timer = setInterval(() => {
      if (!document.hidden) update();
    }, 60000);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
    };
  }, [url, provider, version]);

  async function end(item?: Session) {
    const name = item
      ? [item.device, item.client, stamp(item.signedIn)]
          .filter(Boolean)
          .join(" · ")
      : "all other sessions in this list";
    if (!confirm("Sign out " + name + "? This session stays signed in."))
      return;
    wait(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current: rows[0].id,
          target: item?.id ?? "others",
        }),
      });
      if (!r.ok || !(await r.json()).ok) throw Error();
      say(item ? "Session signed out." : "Other sessions signed out.");
    } catch {
      say("Couldn’t confirm every sign-out. Check the list and try again.");
    } finally {
      refresh((v) => v + 1);
      wait(false);
    }
  }

  return (
    <section
      className={`bg-surface border border-border rounded-2xl p-5 space-y-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">Active sessions</h2>
        <button
          className="min-h-11 px-2 underline"
          onClick={() => refresh((v) => v + 1)}
        >
          Refresh
        </button>
      </div>
      <p className="text-sm text-muted">
        {keyring
          ? "Tally web access through Keyring. Mobile and original Tally sign-ins use Clerk and stay signed in."
          : "Tally sessions through Clerk, including mobile. Keyring web sessions stay signed in."}
      </p>
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex flex-wrap items-center gap-3 rounded-xl bg-paper border border-border p-4"
        >
          <svg
            className="size-6 text-accent"
            aria-hidden="true"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="none"
          >
            {/Mobile|Android|iPhone|iPad/.test(row.device) ? (
              <path d="M7 2h10v20H7zM11 19h2" />
            ) : (
              <path d="M2 4h20v13H2zM12 17v4M7 21h10" />
            )}
          </svg>
          <div className="flex-1 min-w-40">
            <strong>{row.device}</strong>{" "}
            {row.current && (
              <span className="inline-block rounded-full bg-accent/10 text-accent px-2 py-1 text-xs">
                This device
              </span>
            )}
            {row.client && <p className="text-sm">{row.client}</p>}
            <div className="mt-1 text-xs text-muted">
              <p>Signed in {stamp(row.signedIn)}</p>
              <p>Last active {stamp(row.lastActive)}</p>
              <p>Expires {stamp(row.expires)}</p>
            </div>
          </div>
          {!row.current && (
            <button
              className="min-h-11 px-2 underline"
              aria-label={`Sign out ${row.device} ${stamp(row.signedIn)}`}
              disabled={busy}
              onClick={() => end(row)}
            >
              Sign out
            </button>
          )}
        </div>
      ))}
      {rows.length > 1 && (
        <button
          className="min-h-11 w-full rounded-xl border border-border font-medium"
          disabled={busy}
          onClick={() => end()}
        >
          Sign out all other sessions
        </button>
      )}
      <p role="status" className="text-sm">
        {error
          ? "Couldn’t check sessions. Refresh or sign in again."
          : message || (!rows.length && "Checking sessions…")}
      </p>
      <p className="text-xs text-muted">
        Devices may keep cached data. Activity doesn’t confirm a data sync.
      </p>
    </section>
  );
}

export default SessionsSync;
