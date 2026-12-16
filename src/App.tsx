import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { ThemeProvider } from './context/ThemeContext';
import { Navbar } from './components/Navbar';
import { CutoffSimulatorBanner } from './components/CutoffSimulatorBanner';
import { ProtectedRoute } from './components/auth/ProtectedRoute';

import { WelcomePage } from './pages/WelcomePage';
import { HomePage } from './pages/HomePage';
import { AuthPage } from './pages/AuthPage';
import { MenuPage } from './pages/MenuPage';
import { AttendancePage } from './pages/AttendancePage';
import { HistoryPage } from './pages/HistoryPage';
import { DashboardPage } from './pages/DashboardPage';
import { AdminMenuPage } from './pages/AdminMenuPage';

const AppLayout: React.FC = () => {
  const location = useLocation();
  const { isAuthenticated, loading } = useAuth();
  const [displayLocation, setDisplayLocation] = useState(location);
  const [transitionStage, setTransitionStage] = useState<'fadeIn' | 'fadeOut'>('fadeIn');

  useEffect(() => {
    if (location.pathname !== displayLocation.pathname) {
      // Immediately switch if redirecting signed-in user away from '/'
      if (displayLocation.pathname === '/' && isAuthenticated) {
        setDisplayLocation(location);
        setTransitionStage('fadeIn');
        return;
      }

      setTransitionStage('fadeOut');
      const timer = setTimeout(() => {
        setDisplayLocation(location);
        setTransitionStage('fadeIn');
      }, 260);
      return () => clearTimeout(timer);
    }
  }, [location, displayLocation, isAuthenticated]);

  const isWelcomePage = displayLocation.pathname === '/';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors selection:bg-orange-600 selection:text-white">
      {/* Cutoff Simulation & Live IST Banner - only shown after Get Started */}
      {!isWelcomePage && <CutoffSimulatorBanner />}

      {/* Top Navbar */}
      <Navbar />

      {/* Main Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 relative z-10">
        <div
          key={displayLocation.pathname}
          className={transitionStage === 'fadeIn' ? 'animate-page-fade-in' : 'animate-page-fade-out'}
        >
          <Routes location={displayLocation}>
            {/* Welcome explainer page - skipped if user is already signed in */}
            <Route
              path="/"
              element={!loading && isAuthenticated ? <Navigate to="/home" replace /> : <WelcomePage />}
            />

            {/* Home page (accessible without login) */}
            <Route path="/home" element={<HomePage />} />

          {/* Authentication page */}
          <Route path="/auth" element={<AuthPage />} />

          {/* 7-day cyclical weekly menu view */}
          <Route path="/menu" element={<MenuPage />} />

          {/* Protected hosteler attendance marking */}
          <Route
            path="/attendance"
            element={
              <ProtectedRoute allowedRoles={['hosteler']}>
                <AttendancePage />
              </ProtectedRoute>
            }
          />

          {/* Protected hosteler waste impact & history */}
          <Route
            path="/history"
            element={
              <ProtectedRoute allowedRoles={['hosteler']}>
                <HistoryPage />
              </ProtectedRoute>
            }
          />

          {/* Protected manager dashboard & ML prep forecast */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute allowedRoles={['mess_manager']}>
                <DashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected manager menu editor */}
          <Route
            path="/admin/menu"
            element={
              <ProtectedRoute allowedRoles={['mess_manager']}>
                <AdminMenuPage />
              </ProtectedRoute>
            }
          />

          {/* Fallback to /home */}
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Routes>
        </div>
      </main>
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <DataProvider>
          <BrowserRouter>
            <AppLayout />
          </BrowserRouter>
        </DataProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
