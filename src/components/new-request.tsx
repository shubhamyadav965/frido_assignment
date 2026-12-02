"use client";

import { useRouter } from "next/navigation";
import { RequestForm } from "./request-form";

export function NewRequest() {
  const router = useRouter();
  return <RequestForm mode="create" onSaved={(r) => router.push(`/returns/${r.reference}`)} onCancel={() => router.push("/")} />;
}
