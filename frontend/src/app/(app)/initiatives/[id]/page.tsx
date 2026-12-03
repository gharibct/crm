import { LegacyRecordRedirect } from "@/components/shared/legacy-record-redirect";

// Old /initiatives/<id> links go to the lead or opportunity with that id (ids were kept by the split).
export default async function LegacyInitiativePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LegacyRecordRedirect id={id} />;
}
