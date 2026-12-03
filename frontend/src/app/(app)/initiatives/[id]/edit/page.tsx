import { LegacyRecordRedirect } from "@/components/shared/legacy-record-redirect";

export default async function LegacyEditInitiativePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LegacyRecordRedirect id={id} suffix="/edit" />;
}
