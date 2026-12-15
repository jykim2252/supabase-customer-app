import { HashRouter } from 'react-router'
import { AuthProvider } from './context/AuthProvider'
import { AppRoutes } from './routes/AppRoutes'
import './App.css'

/**
 * React + Supabase 인증·보안 시험 및 상세 데이터 조회 루트 컴포넌트 (V3.0).
 * AuthProvider를 HashRouter 외부 최상위에 유지해 라우트 전환 시에도 인증 상태와
 * 세션 오염 위험 보호가 재마운트 없이 일관 유지되도록 구성한다.
 */
function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </AuthProvider>
  )
}

export default App
