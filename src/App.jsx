import { HashRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Navbar from './components/Navbar';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import FleetPage from './pages/FleetPage';
import ProjectsPage from './pages/ProjectsPage';
import CashFlowPage from './pages/CashFlowPage';
import OverheadsPage from './pages/OverheadsPage';
import SimulationPage from './pages/SimulationPage';
import SettingsPage from './pages/SettingsPage';

const PrivateRoute = ({ children }) => {
  const { currentUser } = useAuth();
  const location = useLocation();
  return currentUser ? children : <Navigate to="/login" replace state={{ from: location }} />;
};

function App() {
  return (
    <Router>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </Router>
  );
}

function AppContent() {
  const { currentUser } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans text-slate-800">
      {currentUser && <Navbar />}

      <main className="flex-1">
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          {/* Dashboard Principale */}
          <Route
            path="/"
            element={
              <PrivateRoute>
                <DashboardPage />
              </PrivateRoute>
            }
          />

          {/* Flotta Disponibile */}
          <Route
            path="/fleet"
            element={
              <PrivateRoute>
                <FleetPage />
              </PrivateRoute>
            }
          />
          <Route path="/vehicles" element={<Navigate to="/fleet" replace />} />

          {/* Commesse & Budget Progetti */}
          <Route
            path="/projects"
            element={
              <PrivateRoute>
                <ProjectsPage />
              </PrivateRoute>
            }
          />

          {/* Forecast, Budget & Cash Flow */}
          <Route
            path="/cashflow"
            element={
              <PrivateRoute>
                <CashFlowPage />
              </PrivateRoute>
            }
          />

          {/* Costi Generali & EBITDA Aziendale */}
          <Route
            path="/overheads"
            element={
              <PrivateRoute>
                <OverheadsPage />
              </PrivateRoute>
            }
          />

          {/* Simulatore Costi Tratta / Preventivatore */}
          <Route
            path="/simulation"
            element={
              <PrivateRoute>
                <SimulationPage />
              </PrivateRoute>
            }
          />

          {/* Impostazioni Globali & Tariffe */}
          <Route
            path="/settings"
            element={
              <PrivateRoute>
                <SettingsPage />
              </PrivateRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;
