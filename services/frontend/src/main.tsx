import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import './index.css'
import App from './App.tsx'
import SignIn from './Pages/SignIn.tsx'
import SignUp from './Pages/SignUp.tsx'
import AdminUsers from './Pages/AdminUsers.tsx'
import Home from './Pages/Home.tsx'
import Room from './Pages/Room.tsx'
import Rooms from './Pages/Rooms.tsx'
import Privacy from './Pages/Privacy.tsx'
import Terms from './Pages/Terms.tsx'
import NotFound from './Pages/NotFound.tsx'
import Friends from './Pages/Friends.tsx'
import Messages from './Pages/Messages.tsx'
import DesignSystem from './Pages/DesignSystem.tsx'
import OfflineBanner from './components/OfflineBanner.tsx'
import ErrorBoundary from './app/ErrorBoundary.tsx'
import { SocialProvider } from './social/SocialProvider.tsx'
import { AuthProvider } from './auth/AuthProvider.tsx'
import RequireAuth, { RedirectAdmin, RedirectIfSignedIn } from './auth/RequireAuth.tsx'

// PWA: register the service worker (public/sw.js) so the app can be installed and opens offline.
// Only in the production build: during `npm run dev` a cache would hide your code changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js'))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <OfflineBanner />
          <Routes>
            {/* Public */}
            <Route element={<RedirectAdmin />}>
              <Route path="/" element={<App />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/design-system" element={<DesignSystem />} />
              <Route path="*" element={<NotFound />} />
            </Route>

            {/* Signing in while already signed in just goes where you were headed */}
            <Route element={<RedirectIfSignedIn />}>
              <Route path="/signin" element={<SignIn />} />
              <Route path="/signup" element={<SignUp />} />
            </Route>

            {/* Everything behind the sign-in wall */}
            <Route element={<RequireAuth />}>
              <Route path="/admin" element={<AdminUsers />} />
              <Route element={<RedirectAdmin />}>
                <Route path="/home" element={<Home />} />
                <Route path="/rooms" element={<Rooms />} />
                <Route path="/room/:roomId" element={<Room />} />
                <Route path="/friends" element={<SocialProvider><Friends /></SocialProvider>} />
                <Route path="/messages" element={<SocialProvider><Messages /></SocialProvider>} />
              </Route>
            </Route>
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
