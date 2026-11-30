import { LocationForm } from "../_components/form/location-form";
import { loadLocationFormData } from "../_components/form/load-form-data";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function NewWarehouseLocationPage({ searchParams }: PageProps) {
  const [data, raw] = await Promise.all([
    loadLocationFormData(),
    searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);
  const parent = typeof raw.parent === "string" ? raw.parent : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <LocationForm locations={data.locations} kinds={data.kinds} initialParentId={parent} />
    </div>
  );
}
