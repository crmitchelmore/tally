"use client";

import { useEffect, useRef, useState } from "react";
import { TallyMark } from "@/components/ui/tally-mark";

const week = 7 * 86400000;

export function MigrationPrompt({
  account,
  email,
  enabled,
  linked,
  pending,
}: {
  account: string;
  email?: string;
  enabled?: boolean;
  linked?: boolean;
  pending?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLFormElement>(null);
  const [offered, setOffered] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const storageKey = "tally.keyring.later." + account;
  // Reuse the existing sign-in provision call. Keying the component by
  // account prevents a delayed response appearing for the next user.
  useEffect(() => {
    let live = true;
    void fetch("/api/v1/auth/user", { method: "POST", cache: "no-store" })
      .then(async (r) => (r.status === 200 ? r.json() : null))
      .then((result) => {
        if (
          !live ||
          result?.user?.clerkId !== account ||
          result.keyringMigration !== true
        )
          return;
        const manual =
          new URLSearchParams(location.search).get("keyring") === "connect";
        try {
          if (!manual && Number(localStorage.getItem(storageKey)) > Date.now())
            return;
        } catch {
          if (!manual) return;
        }
        setOffered(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [account, storageKey]);

  const status =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("keyring");
  const confirm = pending === true && status === "confirm";
  const done = linked === true && status === "linked";
  const visible =
    !!enabled &&
    !dismissed &&
    (done ||
      (linked === false &&
        (confirm ||
          (offered && !pending && (!status || status === "connect")))));
  useEffect(() => {
    if (!visible) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [visible]);

  if (!visible) return null;
  const defer = () => {
    if (busy) return;
    if (!done) {
      try {
        localStorage.setItem(storageKey, String(Date.now() + week));
      } catch {}
    }
    if (confirm) {
      cancel.current?.requestSubmit();
      return;
    }
    if (status) {
      const url = new URL(location.href);
      url.searchParams.delete("keyring");
      history.replaceState(history.state, "", url.href);
    }
    setDismissed(true);
  };
  const title = done
    ? "Keyring connected"
    : confirm
      ? "Connect this account?"
      : "Add Keyring sign-in";
  const primary =
    "w-full rounded-full bg-ink px-5 py-3 font-semibold text-paper disabled:opacity-60";
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        defer();
      }}
      aria-labelledby="migration-title"
      aria-describedby="migration-copy"
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl border border-border bg-surface p-6 text-ink shadow-soft backdrop:bg-black/45 sm:p-8"
    >
      <div className="mb-5 flex items-center gap-3 text-sm font-medium text-muted">
        <span aria-hidden="true">
          <TallyMark count={5} size="sm" />
        </span>
        {done ? "Tally" : confirm ? "Step 2 of 2" : "Step 1 of 2"}
      </div>
      <h2
        className="text-2xl font-semibold tracking-tight"
        id="migration-title"
      >
        {title}
      </h2>
      <p className="my-2 break-words text-sm font-medium">{email}</p>
      <div
        id="migration-copy"
        className="mb-6 space-y-3 text-sm leading-6 text-muted"
      >
        {done ? (
          <p>
            Next time you sign in on the web, choose Sign in with Keyring. You
            can still use your usual login on every device.
          </p>
        ) : confirm ? (
          <p>
            Both sign-ins used the same verified email. Only confirm if you own
            both accounts. Your challenges and history will stay here.
          </p>
        ) : (
          <>
            <p>
              Keep all your challenges and history. Verify this email with
              Keyring, then come back to Tally to confirm.
            </p>
            <p>
              Your usual sign-in will still work. You can also do this later in
              Settings.
            </p>
          </>
        )}
      </div>
      {done ? (
        <button className={primary} onClick={defer}>
          Done
        </button>
      ) : (
        <>
          <form
            method="post"
            action={confirm ? "/auth/keyring/confirm" : "/auth/keyring/link"}
            onSubmit={() => setBusy(true)}
          >
            <button className={primary} disabled={busy}>
              {confirm ? "Confirm connection" : "Continue to Keyring"}
            </button>
          </form>
          <form
            ref={cancel}
            method="post"
            action="/auth/keyring/cancel"
            onSubmit={() => setBusy(true)}
          >
            <button
              type="button"
              disabled={busy}
              onClick={defer}
              className="mt-1 w-full rounded-full py-3 text-sm font-medium hover:bg-ink/5"
            >
              {confirm ? "Cancel connection" : "Not now"}
            </button>
          </form>
        </>
      )}
    </dialog>
  );
}
