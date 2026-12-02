import { Suspense } from "react";
import { ListSkeleton, ReturnsDesk } from "@/components/returns-desk";

export default function HomePage() {
  // ReturnsDesk reads the URL's search params, so it renders inside a Suspense boundary.
  return (
    <Suspense fallback={<ListSkeleton />}>
      <ReturnsDesk />
    </Suspense>
  );
}
