import { notFound } from "next/navigation";
import { LocationForm } from "../../_components/form/location-form";
import { loadLocationFormData } from "../../_components/form/load-form-data";

type PageProps = { params: Promise<{ locationId: string }> };

export default async function EditWarehouseLocationPage({ params }: PageProps) {
  const [data, { locationId }] = await Promise.all([loadLocationFormData(), params]);
  // Only a location of the active branch can be edited here.
  const location = data.locations.find((l) => l.id === locationId);
  if (!location) notFound();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <LocationForm
        key={location.id}
        locations={data.locations}
        kinds={data.kinds}
        location={location}
      />
    </div>
  );
}
