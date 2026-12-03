/** The sign-in button, or the signed-in user's menu, in the Ask header. */

"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { Suspense } from "react";

/** Sign in with Clerk's modal; once signed in, Clerk's account menu (manage account, sign out). */
export function AccountControl() {
  return (
    <Suspense>
      <Show when="signed-out">
        <SignInButton mode="modal">
          <button type="button" className="workspace-control account-sign-in">Sign in</button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <UserButton />
      </Show>
    </Suspense>
  );
}
