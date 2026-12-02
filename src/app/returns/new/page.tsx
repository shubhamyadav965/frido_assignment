import { NewRequest } from "@/components/new-request";

export default function NewRequestPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Raise a return request</h1>
        <p className="text-sm text-slate-500">A reference number is generated automatically once the request is saved.</p>
      </div>
      <div className="card p-4 sm:p-6">
        <NewRequest />
      </div>
    </div>
  );
}
