"use client";
import { useUser as useLegacyUser, useClerk } from "@clerk/nextjs";
import useSWR from "swr";
import { useCallback, useEffect } from "react";

type Status = {
  enabled: boolean;
  linked?: boolean;
  pending?: boolean;
  expires?: number;
  profile?: { name: string; email: string };
};
export function useTallyUser() {
  const legacy = useLegacyUser();
  const clerk = useClerk();
  const { data, isLoading } = useSWR<Status>(
    legacy.isLoaded
      ? ["/auth/keyring/session", legacy.user?.id ?? "anonymous"]
      : null,
    async () => {
      const r = await fetch("/auth/keyring/session", { cache: "no-store" });
      return r.ok ? r.json() : { enabled: false };
    },
    {
      shouldRetryOnError: false,
      revalidateOnFocus: true,
      refreshInterval: 60000,
    },
  );
  const profile = !legacy.isSignedIn ? data?.profile : undefined;
  const keyring = Boolean(profile);
  const signOut = useCallback(
    async (options?: { redirectUrl?: string }) => {
      // Remove any secondary session as well. Never reveal a previously hidden account on logout.
      if (keyring) {
        const form = document.createElement("form");
        form.method = "POST";
        form.action = "/auth/keyring/logout";
        document.body.appendChild(form);
        form.submit();
        return;
      }
      const result = await fetch("/auth/keyring/logout", {
        method: "POST",
        redirect: "manual",
      });
      if (!result.ok && result.type !== "opaqueredirect")
        throw Error("Unable to clear account session");
      await clerk.signOut(options);
    },
    [clerk, keyring],
  );
  useEffect(() => {
    if (!profile || !data?.expires) return;
    const timer = setTimeout(
      () => location.replace("/sign-in?keyring=expired"),
      Math.max(0, data.expires * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [profile, data?.expires]);
  return {
    originalId: legacy.user?.id,
    isLoaded: legacy.isLoaded && (!!legacy.isSignedIn || !isLoading),
    isSignedIn: !!legacy.isSignedIn || keyring,
    signOut,
    keyring,
    enabled: data?.enabled,
    pending: data?.pending,
    linked: data?.linked,
    user:
      legacy.user ??
      (profile
        ? {
            fullName: profile.name,
            firstName: profile.name.split(" ")[0],
            primaryEmailAddress: { emailAddress: profile.email },
            imageUrl: "",
            username: null,
          }
        : null),
  };
}

export function KeyringLogin() {
  const { data } = useSWR<Status>(
    "/auth/keyring/session",
    async (path: string) => (await fetch(path, { cache: "no-store" })).json(),
  );
  if (!data?.enabled) return null;
  const status =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("keyring");
  return (
    <div className="mb-6 max-w-sm text-center">
      {status === "unlinked" && (
        <p role="status" className="mb-3 text-sm">
          We couldn’t open a linked account. Use your original Tally login, then
          follow the prompt or open Settings.
        </p>
      )}
      {status === "expired" && (
        <p role="status">Your Keyring session expired. Sign in again.</p>
      )}
      <form method="post" action="/auth/keyring/login">
        <button className="rounded-full bg-accent px-6 py-3 font-medium text-white">
          Sign in with Keyring
        </button>
      </form>
      <p className="mt-2 text-sm text-muted">
        First time? Sign in below and follow the prompt or open Settings.
      </p>
    </div>
  );
}
export function Connection({
  pending,
  linked,
}: {
  pending?: boolean;
  linked?: boolean;
}) {
  const status =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("keyring");
  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="text-lg font-semibold text-ink">Keyring</h2>
      {linked ? (
        <p className="mt-2 text-muted">
          Connected. Your existing Tally sign-in still works.{" "}
          <a
            className="inline-block underline underline-offset-4"
            href="https://tally.mitchelmore.uk/"
            rel="noreferrer"
          >
            Manage Tally passkeys
          </a>
        </p>
      ) : (
        <>
          {status === "failed" && (
            <p role="alert">
              Couldn’t connect accounts. Check your verified primary email and
              try again.
            </p>
          )}
          <p className="my-3 text-sm text-muted">
            {pending
              ? "Connect the Keyring identity you just verified to this Tally account? Only confirm if both are yours."
              : "Use the same verified primary email to add a new sign-in. Your challenges, history and current login stay in place."}
          </p>
          <div className="flex gap-3">
            <form
              method="post"
              action={pending ? "/auth/keyring/confirm" : "/auth/keyring/link"}
            >
              <button className="rounded-full bg-accent px-5 py-3 text-white">
                {pending ? "Confirm connection" : "Connect Keyring"}
              </button>
            </form>
            {pending && (
              <form method="post" action="/auth/keyring/cancel">
                <button className="px-3 py-3">Cancel</button>
              </form>
            )}
          </div>
        </>
      )}
    </section>
  );
}
