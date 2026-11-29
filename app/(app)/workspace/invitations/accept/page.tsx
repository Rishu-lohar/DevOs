import { InvitationResponse } from "./response";

type PageProps = { searchParams: Promise<{ token?: string }> };

export default async function AcceptInvitationPage({ searchParams }: PageProps) {
  const { token } = await searchParams;
  return <InvitationResponse token={token ?? ""} />;
}
