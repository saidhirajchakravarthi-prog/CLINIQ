import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Sidebar } from './Sidebar';

export function AppLayout() {
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  return (
    <div className="workspace-layout flex h-dvh min-h-0 overflow-hidden bg-ivory">
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
      />

      <div className="workspace-main-column flex min-w-0 flex-1 flex-col overflow-hidden" data-route={location.pathname}>
        <Header onMenuClick={() => setMobileSidebarOpen(true)} />
        <main id="main-content" className="workspace-main min-h-0 flex-1 overflow-y-auto bg-ivory">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
