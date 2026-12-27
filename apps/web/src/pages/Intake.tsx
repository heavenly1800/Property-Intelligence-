import DashboardLayout from "../components/layout/DashboardLayout";
import PageHeader from "../components/ui/PageHeader";
import PropertyIntakeForm from "../components/property/PropertyIntakeForm";
import { Link } from "react-router-dom";

export default function Intake() {
  return (
    <DashboardLayout>
      <PageHeader
        title="Add a property"
        subtitle="Enter an address, parcel number (APN), or link to start checking a property."
      />

      <PropertyIntakeForm />
      <div style={{ marginTop: 20 }}>
        <Link to="/share">Save a listing</Link>
        <p>Paste listing text, save its source URL, and optionally attach photos.</p>
      </div>
    </DashboardLayout>
  );
}
