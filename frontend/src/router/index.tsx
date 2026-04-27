import { BrowserRouter, Routes, Route } from 'react-router-dom'
import LandingPage from '@/pages/landing/LandingPage'
import Login from '@/pages/auth/Login'
import Register from '@/pages/auth/Register'
import PendingApproval from '@/pages/auth/PendingApproval'
import PageNotFound from '@/pages/layout/PageNotFound'
import { PendingGuard } from '@/components/auth/PendingGuard'

export default function Router() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route
          path="/login"
          element={
            <PendingGuard>
              <Login />
            </PendingGuard>
          }
        />
        <Route
          path="/register"
          element={
            <PendingGuard>
              <Register />
            </PendingGuard>
          }
        />
        <Route path="/pending-approval" element={<PendingApproval />} />
        <Route path="*" element={<PageNotFound />} />
      </Routes>
    </BrowserRouter>
  )
}
