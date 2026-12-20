import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { ScientificResearchScene } from './components/science/ScientificResearchScene';
import { AuthProvider } from './lib/authContext';
import { useAuth } from './lib/useAuth';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((module) => ({ default: module.OverviewPage })));
const ClinicalTrialsPage = lazy(() => import('./pages/ClinicalTrialsPage').then((module) => ({ default: module.ClinicalTrialsPage })));
const ParticipantsPage = lazy(() => import('./pages/ParticipantsPage').then((module) => ({ default: module.ParticipantsPage })));
const PublicationsPage = lazy(() => import('./pages/PublicationsPage').then((module) => ({ default: module.PublicationsPage })));
const ImagingPage = lazy(() => import('./pages/ImagingPage').then((module) => ({ default: module.ImagingPage })));
const DataSourcesPage = lazy(() => import('./pages/DataSourcesPage').then((module) => ({ default: module.DataSourcesPage })));
const DataQualityPage = lazy(() => import('./pages/DataQualityPage').then((module) => ({ default: module.DataQualityPage })));
const AuditTrailPage = lazy(() => import('./pages/AuditTrailPage').then((module) => ({ default: module.AuditTrailPage })));
const ModuleStatusPage = lazy(() => import('./pages/ModuleStatusPage').then((module) => ({ default: module.ModuleStatusPage })));
const LandingPage = lazy(() => import('./pages/LandingPage').then((module) => ({ default: module.LandingPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((module) => ({ default: module.LoginPage })));
const ResearchSitesPage = lazy(() => import('./pages/ResearchSitesPage').then((module) => ({ default: module.ResearchSitesPage })));
const ParticipantJourneyPage = lazy(() => import('./pages/ParticipantJourneyPage').then((module) => ({ default: module.ParticipantJourneyPage })));
const AdverseEventPage = lazy(() => import('./pages/AdverseEventPage').then((module) => ({ default: module.AdverseEventPage })));
const FormulationTraceabilityPage = lazy(() => import('./pages/FormulationTraceabilityPage').then((module) => ({ default: module.FormulationTraceabilityPage })));
const ProtocolDeviationPage = lazy(() => import('./pages/ProtocolDeviationPage').then((module) => ({ default: module.ProtocolDeviationPage })));

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[220px] items-center justify-center" role="status" aria-live="polite">
      <span className="text-xs font-medium text-[#64816C]">Loading workspace…</span>
    </div>
  );
}

function RequireAuth() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && !user) {
      navigate('/login', { replace: true });
    }
  }, [isLoading, user, navigate]);

  if (isLoading) return null;
  if (!user) return null;
  return <Outlet />;
}

export default function App() {
  const location = useLocation();

  return (
    <AuthProvider>
      <div className="cliniq-app-root" data-route={location.pathname}>
        <div className="app-science-backdrop" aria-hidden="true">
          <ScientificResearchScene />
        </div>
        <div className="app-route-layer">
          <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<AppLayout />}>
                <Route path="dashboard" element={<OverviewPage />} />
                <Route path="clinical-trials" element={<ClinicalTrialsPage />} />
                <Route path="participants" element={<ParticipantsPage />} />
                <Route path="publications" element={<PublicationsPage />} />
                <Route path="imaging" element={<ImagingPage />} />
                <Route path="data-sources" element={<DataSourcesPage />} />
                <Route path="research-sites" element={<ResearchSitesPage />} />
                <Route path="participant-journey" element={<ParticipantJourneyPage />} />
                <Route path="edc" element={<ModuleStatusPage module="edc" />} />
                <Route path="ai-intelligence" element={<DataQualityPage />} />
                <Route path="safety" element={<AdverseEventPage />} />
                <Route path="protocol-deviations" element={<ProtocolDeviationPage />} />
                <Route path="formulations" element={<FormulationTraceabilityPage />} />
                <Route path="documents" element={<ModuleStatusPage module="documents" />} />
                <Route path="cdisc-fhir" element={<ModuleStatusPage module="standards" />} />
                <Route path="regulatory" element={<ModuleStatusPage module="regulatory" />} />
                <Route path="audit-trail" element={<AuditTrailPage />} />
                <Route path="users" element={<ModuleStatusPage module="users" />} />
                <Route path="settings" element={<ModuleStatusPage module="settings" />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Route>
            </Route>
          </Routes>
          </Suspense>
        </div>
      </div>
    </AuthProvider>
  );
}
