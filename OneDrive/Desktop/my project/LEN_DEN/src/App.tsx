import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from './components/auth/ProtectedRoute'
import { PublicRoute } from './components/auth/PublicRoute'
import { AppLayout } from './components/layout/AppLayout'
import { DashboardPage } from './pages/DashboardPage'
import {
  BorrowedPage,
  PeoplePage,
  RemindersPage,
  SettingsPage,
  TransactionsPage,
  LentPage,
} from './pages/WorkspacePages'
import { AuthPage } from './pages/AuthPage'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { PersonProfilePage } from './pages/PersonProfilePage'
import { PwaExperience } from './components/pwa/PwaExperience'

const MyFinancesPage = lazy(() => import('./pages/MyFinancesPage').then((module) => ({ default: module.MyFinancesPage })))

function App() {
  return (
    <>
      <PwaExperience />
      <Routes>
        <Route element={<PublicRoute />}>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        </Route>
        <Route element={<PublicRoute allowAuthenticated />}>
          <Route path="/reset-password" element={<ResetPasswordPage />} />
        </Route>

        <Route path="/demo" element={<AppLayout demoMode />}>
          <Route index element={<Navigate replace to="dashboard" />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="people" element={<PeoplePage />} />
          <Route path="money-lent" element={<LentPage />} />
          <Route path="money-borrowed" element={<BorrowedPage />} />
          <Route path="transactions" element={<TransactionsPage />} />
          <Route path="reminders" element={<RemindersPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/my-finances" element={<Suspense fallback={<div className="my-finances__state" role="status">Loading My Finances…</div>}><MyFinancesPage /></Suspense>} />
            <Route path="/people" element={<PeoplePage />} />
            <Route path="/people/:personId" element={<PersonProfilePage />} />
            <Route path="/money-lent" element={<LentPage />} />
            <Route path="/money-borrowed" element={<BorrowedPage />} />
            <Route path="/transactions" element={<TransactionsPage />} />
            <Route path="/reminders" element={<RemindersPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Route>

        <Route path="/" element={<Navigate replace to="/dashboard" />} />
        <Route path="*" element={<Navigate replace to="/dashboard" />} />
      </Routes>
    </>
  )
}

export default App
