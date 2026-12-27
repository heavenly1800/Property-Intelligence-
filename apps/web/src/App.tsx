import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";

import Dashboard from "./pages/Dashboard";
import BuyerDirectory from "./pages/BuyerDirectory";
import DashboardLayout from "./components/layout/DashboardLayout";
import WholesaleScanner from "./pages/WholesaleScanner";

import { marketDiscoveryPath } from "./pages/marketDiscoveryModel";
import SavedOpportunities from "./pages/SavedOpportunities";
import { savedOpportunitiesPath } from "./pages/savedOpportunitiesModel";
import Properties from "./pages/Properties";
import PropertyDetail from "./pages/PropertyDetail";
import  Intake  from "./pages/Intake";
import Settings from "./pages/Settings";
import Share from "./pages/Share";
import NotificationsPage from "./pages/Notifications";
import SignIn from "./pages/SignIn";
import UpdatePassword from "./pages/UpdatePassword";
import AcceptInvitation from "./pages/AcceptInvitation";
import ProtectedRoute from "./components/auth/ProtectedRoute";
import { WholesaleMarketSession } from "./context/WholesaleMarketSession";


const MarketDiscovery = lazy(() => import("./pages/MarketDiscovery"));

export default function App() {
  return (
    <BrowserRouter>
      <WholesaleMarketSession>
      <Routes><Route path="/sign-in" element={<SignIn/>}/><Route path="/update-password" element={<UpdatePassword/>}/><Route path="/invitations/accept" element={<AcceptInvitation/>}/>
        <Route
          path="/"
          element={<ProtectedRoute><Dashboard /></ProtectedRoute>}
        />

        <Route
          path="/properties"
          element={<ProtectedRoute><Properties /></ProtectedRoute>}
        />

        <Route
          path="/properties/:id"
          element={<ProtectedRoute><DashboardLayout fullBleed><PropertyDetail /></DashboardLayout></ProtectedRoute>}
        />

        <Route
    path="/intake"
    element={<ProtectedRoute><Intake /></ProtectedRoute>}
/>

        <Route
          path="/settings"
          element={<ProtectedRoute><Settings /></ProtectedRoute>}
        />
        <Route path="/share" element={<ProtectedRoute><Share /></ProtectedRoute>} />
        <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
      <Route path={marketDiscoveryPath} element={<ProtectedRoute><DashboardLayout fullBleed><Suspense fallback={<p role="status">Loading market discovery…</p>}><MarketDiscovery /></Suspense></DashboardLayout></ProtectedRoute>} />
      <Route path="/wholesale-scanner/*" element={<ProtectedRoute><DashboardLayout fullBleed><WholesaleScanner /></DashboardLayout></ProtectedRoute>} />
      <Route path={savedOpportunitiesPath} element={<ProtectedRoute><DashboardLayout fullBleed><SavedOpportunities /></DashboardLayout></ProtectedRoute>} />
      <Route path="/buyers" element={<ProtectedRoute><DashboardLayout fullBleed><BuyerDirectory /></DashboardLayout></ProtectedRoute>} />
      </Routes>
      </WholesaleMarketSession>
    </BrowserRouter>
  );
}
