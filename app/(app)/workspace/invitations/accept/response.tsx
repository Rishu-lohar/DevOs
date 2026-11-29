"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest } from "@/lib/client-api";

export function InvitationResponse({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState("");

  async function respond(decision: "accept" | "reject") {
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/workspace/invitations/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, decision }),
      });
      setResult(decision === "accept" ? "Invitation accepted." : "Invitation rejected.");
      if (decision === "accept") router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to respond to invitation");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Project invitation" description="Review and respond to your invitation." />
      <PageBody>
        <Card className="max-w-xl space-y-4 p-5">
          <p className="text-sm text-text-secondary">
            Accepting adds the account currently signed in to the invited project. The invitation expires after seven days.
          </p>
          {!token && <p role="alert" className="text-sm text-danger">Invitation link is invalid.</p>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {result && <p role="status" className="text-sm text-success">{result}</p>}
          <div className="flex gap-2">
            <Button disabled={!token || busy || Boolean(result)} onClick={() => void respond("accept")}>
              {busy ? "Processing…" : "Accept"}
            </Button>
            <Button variant="secondary" disabled={!token || busy || Boolean(result)} onClick={() => void respond("reject")}>
              Reject
            </Button>
          </div>
        </Card>
      </PageBody>
    </>
  );
}
