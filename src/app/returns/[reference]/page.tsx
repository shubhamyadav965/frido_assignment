import { Suspense } from "react";
import { DetailSkeleton, RequestDetail } from "@/components/request-detail";

export default function RequestPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <RequestDetail />
    </Suspense>
  );
}
