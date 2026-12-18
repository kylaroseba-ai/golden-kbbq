import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { Logo } from './components/ui'
import { Gate, Layout, navFor } from './components/Layout'
import { Login, NotConfigured, PinScreen, SetPassword } from './pages/Login'
import { isConfigured } from './lib/backend'
import { lazy, Suspense } from 'react'

// PERF-1: each area loads only when it is opened, so customers on /book don't download the staff app.
// Staff devices still work offline: the service worker keeps every page file.
const named = <T extends Record<string, any>, K extends keyof T>(load: () => Promise<T>, key: K) =>
  lazy(() => load().then((m) => ({ default: m[key] })))
const floor = () => import('./pages/Floor'), session = () => import('./pages/Session'), billing = () => import('./pages/Billing')
const kitchen = () => import('./pages/Kitchen'), inv = () => import('./pages/Inventory'), res = () => import('./pages/Reservations')
const manage = () => import('./pages/Manage'), team = () => import('./pages/Team')
const Floor = named(floor, 'Floor'), SessionPage = named(session, 'SessionPage')
const InvoicePage = named(billing, 'InvoicePage'), ShiftPage = named(billing, 'ShiftPage'), ReceiptsPage = named(billing, 'ReceiptsPage'), Kitchen = named(kitchen, 'Kitchen')
const CountDetail = named(inv, 'CountDetail'), CountSheet = named(inv, 'CountSheet'), CountsPage = named(inv, 'CountsPage')
const DeliveryPage = named(inv, 'DeliveryPage'), PrepPage = named(inv, 'PrepPage'), ReorderPage = named(inv, 'ReorderPage')
const StockLogPage = named(inv, 'StockLogPage'), StockPage = named(inv, 'StockPage'), SuppliersPage = named(inv, 'SuppliersPage'), WastePage = named(inv, 'WastePage')
const ExpensesPage = named(() => import('./pages/Expenses'), 'ExpensesPage')
const BookPage = named(res, 'BookPage'), ReservationsPage = named(res, 'ReservationsPage')
const AdminPage = named(manage, 'AdminPage'), AlertsPage = named(manage, 'AlertsPage'), Dashboard = named(manage, 'Dashboard')
const NotFound = named(manage, 'NotFound'), Reports = named(manage, 'Reports'), SyncPage = named(manage, 'SyncPage')
const ShiftsPage = named(team, 'ShiftsPage'), TimeClock = named(team, 'TimeClock')

// Developer-only preview of the report screens with sample data (removed from production builds)
const DevReports = import.meta.env.DEV ? lazy(() => import('./pages/DevReports')) : null

const Loading = () => <div className="grid place-items-center h-full min-h-[50vh]"><Logo className="h-14 opacity-70 animate-pulse" /></div>

function Home() {
  const { roles } = useAuth()
  return <Navigate to={navFor(roles)[0]?.to ?? '/time'} replace />
}

export default function App() {
  const auth = useAuth()
  if (!isConfigured()) return <NotConfigured />
  // the public booking page never waits for the staff sign-in check
  if (location.pathname === '/book') return <Suspense fallback={<Loading />}><BookPage /></Suspense>
  if (DevReports && location.pathname === '/dev/reports') return <Suspense fallback={<Loading />}><DevReports /></Suspense>
  if (!auth.ready) return <div className="grid place-items-center h-full"><Logo className="h-16 opacity-80 animate-pulse" /></div>
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
      <Route path="/book" element={<BookPage />} />
      {auth.needsPassword && auth.who.mode === 'personal' ? <Route path="*" element={<SetPassword />} />
        : auth.who.mode === 'none' ? <Route path="*" element={<Login />} />
        : auth.who.mode === 'device' && !auth.staff ? <Route path="*" element={<PinScreen />} />
        : (
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="dashboard" element={<Gate roles={['owner', 'manager']}><Dashboard /></Gate>} />
            <Route path="floor" element={<Gate roles={['server', 'cashier', 'manager']}><Floor /></Gate>} />
            <Route path="session/:id" element={<Gate roles={['server', 'cashier', 'manager']}><SessionPage /></Gate>} />
            <Route path="invoice/:id" element={<Gate roles={['cashier', 'manager']}><InvoicePage /></Gate>} />
            <Route path="shift" element={<Gate roles={['cashier', 'manager']}><ShiftPage /></Gate>} />
            <Route path="receipts" element={<Gate roles={['cashier', 'manager']}><ReceiptsPage /></Gate>} />
            <Route path="expenses" element={<Gate roles={['cashier', 'manager']}><ExpensesPage /></Gate>} />
            <Route path="kitchen" element={<Gate roles={['kitchen', 'manager']}><Kitchen /></Gate>} />
            <Route path="reservations" element={<Gate roles={['cashier', 'manager']}><ReservationsPage /></Gate>} />
            <Route path="stock" element={<Gate roles={['kitchen', 'manager']}><StockPage /></Gate>} />
            <Route path="stock-log" element={<Gate roles={['kitchen', 'manager']}><StockLogPage /></Gate>} />
            <Route path="deliveries" element={<Gate roles={['kitchen', 'manager']}><DeliveryPage /></Gate>} />
            <Route path="prep" element={<Gate roles={['kitchen', 'manager']}><PrepPage /></Gate>} />
            <Route path="waste" element={<Gate roles={['kitchen', 'manager']}><WastePage /></Gate>} />
            <Route path="counts" element={<Gate roles={['kitchen', 'manager']}><CountsPage /></Gate>} />
            <Route path="counts/new/:type" element={<Gate roles={['kitchen', 'manager']}><CountSheet /></Gate>} />
            <Route path="counts/:id" element={<Gate roles={['kitchen', 'manager']}><CountDetail /></Gate>} />
            <Route path="suppliers" element={<Gate roles={['manager', 'kitchen']}><SuppliersPage /></Gate>} />
            <Route path="reorder" element={<Gate roles={['kitchen', 'manager']}><ReorderPage /></Gate>} />
            <Route path="reports" element={<Gate roles={['manager']}><Reports /></Gate>} />
            <Route path="admin" element={<Gate roles={['manager']}><AdminPage /></Gate>} />
            <Route path="time" element={<TimeClock />} />
            <Route path="shifts" element={<Gate roles={['manager']}><ShiftsPage /></Gate>} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="sync" element={<SyncPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        )}
    </Routes>
    </Suspense>
  )
}
