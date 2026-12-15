"use client";

import { AppHeader } from "@/components/ui/app-header";
import { useTallyUser } from "@/lib/keyring/client";
import { MigrationPrompt } from "@/lib/keyring/migration-prompt";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const {
    user,
    isLoaded,
    isSignedIn,
    signOut,
    keyring,
    originalId,
    enabled,
    linked,
    pending,
  } = useTallyUser();
  const syncState = "synced" as const;

  const appUser =
    isLoaded && isSignedIn && user
      ? {
          name:
            user.fullName ?? user.primaryEmailAddress?.emailAddress ?? "User",
          avatarUrl: user.imageUrl,
        }
      : null;

  return (
    <div className="min-h-screen bg-paper">
      {isLoaded && isSignedIn && originalId && !keyring && (
        <MigrationPrompt
          key={originalId}
          account={originalId}
          email={user?.primaryEmailAddress?.emailAddress}
          enabled={enabled}
          linked={linked}
          pending={pending}
        />
      )}
      <AppHeader
        user={appUser}
        syncState={syncState}
        onSignOut={() => {
          signOut({ redirectUrl: "/" });
        }}
      />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  );
}
